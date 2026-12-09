// Zwifts eigenes Straßennetz einer Welt (nur lesend), aus Worlds\worldN\data_1.wad → road.xml:
//   - jede Straße als Kurve durch Stützpunkte (Catmull-Rom, oder Bezier mit Tangenten, wo road.xml
//     splineType Bezier angibt, etwa Watopias Küstenstraße). Die Stelle auf der Straße (road time,
//     0 bis 1) verteilt sich gleichmäßig auf die Kurvenstücke: bei offenen Straßen ohne den ersten
//     und letzten Stützpunkt, bei Ringstraßen über alle. Gegen die Routenpunkte geprüft: Median 1 cm.
//   - Kreuzungen (INTERSECTIONMARKER): je Straße und Fahrtrichtung die Abzweigungen, die Zwift an
//     dieser Stelle anbietet, mit Zielstraße, Richtung auf der Zielstraße und Stelle des Wechsels.
// Damit kennt das Navi auch Straßen und Abzweigungen, über die keine Route führt.
// Das Ergebnis wird je Welt in data/roads/ zwischengespeichert (neu, wenn Zwift die Datei ändert).
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readWadFile} from './wad.mjs';
import {findInstallDir} from './zwiftpaths.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CACHE = path.join(ROOT, 'data', 'roads');
const VERSION = 5; // 4: Abbiegeart (kind) auch in den Kreuzungsmarken; 5: Bezier-Straßen

// Zwifts Programmordner. Der Server legt ihn mit setZwiftInstall fest (Startoption, gespeicherter
// Ordner oder Suche, siehe zwiftpaths.mjs); allein aufgerufene Werkzeuge suchen selbst.
let chosenInstall;
export function zwiftInstallArg() {
    const i = process.argv.indexOf('--zwift-install');
    return (i >= 0 && process.argv[i + 1]) || process.env.ZWIFT_INSTALL || null;
}
export function zwiftInstallDir() {
    if (chosenInstall !== undefined) return chosenInstall;
    return findInstallDir({arg: zwiftInstallArg()}).dir;
}
export function setZwiftInstall(dir) { chosenInstall = dir || null; loaded.clear(); }

export function parseRoadXml(xml) {
    const roads = [], junctions = [], markers = [];
    for (const m of xml.matchAll(/<road>([\s\S]*?)<\/road>/g)) {
        const b = m[1], num = tag => { const v = b.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)); return v ? +v[1] : null; };
        const id = num('id');
        if (id == null) continue;
        const nodes = [], tin = [], tout = [], straight = [];
        const v3 = s => s ? s.replace(/[{}]/g, '').split(',').map(v => Math.round(+v)) : [null, null, null];
        for (const n of b.matchAll(/<ent type="ENTITY_TYPE_ROADNODE"([^>]*)>/g)) {
            const attr = k => (n[1].match(new RegExp(` ${k}="([^"]*)"`)) || [])[1];
            const pos = attr('m_pos');
            if (!pos) continue;
            nodes.push(...v3(pos)); tin.push(...v3(attr('m_tangentIn'))); tout.push(...v3(attr('m_tangentOut')));
            if (attr('m_bStraight') === '1') straight.push(nodes.length / 3 - 1);
        }
        const name = (b.match(/<roadName>([^<]*)<\/roadName>/) || [])[1] || '';
        const road = {id, nodes, looped: num('looped') === 1, oneWay: num('oneWay') === 1, sport: num('allowedSport') ?? 3,
            available: num('isAvailable') !== 0, paddock: num('roadIsPaddock') === 1, name};
        // Bezier-Straßen: Tangenten je Stützpunkt (fehlt eine, rechnet roadAt sie wie Catmull-Rom) und
        // gerade Stücke (ab einem Stützpunkt mit m_bStraight bis zum nächsten)
        if (/<splineType>\s*Bezier\s*</i.test(b)) road.bez = {tin, tout, straight};
        roads.push(road);
        // Attribute in beliebiger Reihenfolge (manche Marken haben vorher z. B. m_Name="…")
        for (const k0 of b.matchAll(/INTERSECTIONMARKER"([^>]*)>([\s\S]*?)<\/ent>/g)) {
            const attr = n => (k0[1].match(new RegExp(`${n}="([^"]*)"`)) || [])[1];
            if (attr('m_roadTime1') == null || attr('m_roadTime2') == null) continue;
            const k = [k0[0], attr('m_roadTime1'), attr('m_roadTime2'), k0[2]];
            const markerId = +(attr('m_markerId') ?? -1);
            for (const [dir, fwd] of [['forward', true], ['reverse', false]]) {
                const s = (k[3].match(new RegExp(`<${dir}>([\\s\\S]*?)</${dir}>`)) || [])[1] || '';
                const opts = [];
                for (const o of s.matchAll(/<option>([^<]*)<\/option>/g)) {
                    // Zielstraße, Abbiegeart, Symbol, Richtung auf der Zielstraße, Stelle des Wechsels
                    // (≥ 1000: auf derselben Straße weiter), ?, Name, ...
                    const f = o[1].split(',');
                    const at = +f[4];
                    const j = {from: id, fwd, win: [+k[1], +k[2]], to: +f[0], kind: +f[1], toFwd: f[3] === 'true',
                        at: at >= 1000 ? null : at, label: f[6] || ''};
                    junctions.push(j); opts.push(j);
                }
                if (opts.length) markers.push({road: id, fwd, id: markerId, win: [+k[1], +k[2]], opts});
            }
        }
    }
    return {roads, junctions, markers};
}

// --- Kurve ---
const cr = (p0, p1, p2, p3, u) => { const u2 = u * u, u3 = u2 * u; return 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (3 * p1 - p0 - 3 * p2 + p3) * u3); };
export function roadAt(rd, t) {
    const P = rd.nodes, N = P.length / 3;
    let f, idx;
    if (rd.looped) { f = (((t % 1) + 1) % 1) * N; idx = k => ((k % N) + N) % N; }
    else { f = 1 + Math.max(0, Math.min(1, t)) * (N - 3); idx = k => Math.max(0, Math.min(N - 1, k)); }
    const i = Math.min(Math.floor(f), rd.looped ? N - 1 : N - 3), u = f - i;
    const a = idx(i - 1) * 3, b = idx(i) * 3, c = idx(i + 1) * 3, d = idx(i + 2) * 3;
    if (rd.bez) return bezAt(rd.bez, P, a, b, c, d, u, i);
    return {x: cr(P[a], P[b], P[c], P[d], u), y: cr(P[a + 1], P[b + 1], P[c + 1], P[d + 1], u), z: cr(P[a + 2], P[b + 2], P[c + 2], P[d + 2], u)};
}
// Bezier-Stück von Stützpunkt b nach c: Kontrollpunkte b + Tangente hinaus und c + Tangente herein
// (Zwifts Tangente herein zeigt rückwärts). Ohne Tangente wie Catmull-Rom: (Nachfolger − Vorgänger) / 6.
// Gegen Zwifts Routenpunkte geprüft (Watopia, Küstenstraße 149): Median 0,5 m statt bis zu 30 m daneben.
function bezAt(z, P, a, b, c, d, u, i) {
    const out = {};
    if (z.straight.includes(i)) { for (const [k, ax] of [[0, 'x'], [1, 'y'], [2, 'z']]) out[ax] = P[b + k] + u * (P[c + k] - P[b + k]); return out; }
    const w0 = (1 - u) ** 3, w1 = 3 * u * (1 - u) ** 2, w2 = 3 * u * u * (1 - u), w3 = u ** 3;
    for (const [k, ax] of [[0, 'x'], [1, 'y'], [2, 'z']]) {
        const c1 = P[b + k] + (z.tout[b + k] ?? (P[c + k] - P[a + k]) / 6);
        const c2 = P[c + k] + (z.tin[c + k] ?? (P[b + k] - P[d + k]) / 6);
        out[ax] = w0 * P[b + k] + w1 * c1 + w2 * c2 + w3 * P[c + k];
    }
    return out;
}
// Punkte entlang der Straße, etwa alle `step` cm: [{t, x, z}]; dazu die Länge (cm)
export function sampleRoad(rd, step = 1000) {
    const fine = [];
    const n0 = Math.max(16, (rd.nodes.length / 3) * 8);
    for (let k = 0; k <= n0; k++) { const t = k / n0, p = roadAt(rd, t); fine.push({t, x: p.x, z: p.z}); }
    let len = 0;
    for (let k = 1; k < fine.length; k++) len += Math.hypot(fine[k].x - fine[k - 1].x, fine[k].z - fine[k - 1].z);
    const n = Math.max(2, Math.ceil(len / step)), pts = [];
    for (let k = 0; k <= n; k++) { const t = k / n, p = roadAt(rd, t); pts.push({t, x: p.x, z: p.z}); }
    return {pts, length: len};
}
function nearestT(rd, x, z) {
    const {pts} = sampleRoad(rd, 500);
    let best = 0, bd = Infinity;
    for (const p of pts) { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p.t; } }
    // fein nachsuchen
    const h = 1 / pts.length;
    for (let k = -20; k <= 20; k++) { const t = best + k * h / 10, p = roadAt(rd, t); const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = t; } }
    return {t: rd.looped ? ((best % 1) + 1) % 1 : Math.max(0, Math.min(1, best)), dist: bd};
}

function build(world) {
    const dir = zwiftInstallDir();
    if (!dir) return null;
    const file = path.join(dir, 'assets', 'Worlds', `world${world}`, 'data_1.wad');
    if (!fs.existsSync(file)) return null;
    const st = fs.statSync(file), stamp = `${VERSION}|${st.size}|${Math.round(st.mtimeMs)}`;
    const cacheFile = path.join(CACHE, `world${world}.json`);
    try {
        const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
        if (c.stamp === stamp) return c;
    } catch { /* noch nicht zwischengespeichert */ }
    const xml = readWadFile(file, `Worlds/world${world}/road.xml`);
    if (!xml) return null;
    const {roads, junctions, markers} = parseRoadXml(xml.toString('utf8'));
    const byId = new Map(roads.map(r => [r.id, r]));
    // Wechsel auf eine andere Straße: Stelle auf der Zielstraße aus der Lage der Kreuzung
    const out = [];
    for (const j of junctions) {
        if (j.at == null || j.to === j.from) continue;
        const a = byId.get(j.from), b = byId.get(j.to);
        if (!a || !b || a.nodes.length < 12 || b.nodes.length < 12) continue;
        const p = roadAt(a, j.at), q = nearestT(b, p.x, p.z);
        if (q.dist > 5000) continue; // passt nicht zusammen
        j.toAt = +q.t.toFixed(6);
        out.push({from: j.from, fwd: j.fwd, at: +j.at.toFixed(6), to: j.to, toAt: j.toAt, toFwd: j.toFwd, kind: j.kind, label: j.label});
    }
    // Kreuzungsmarken mit allen Möglichkeiten (auch "auf der Straße bleiben") für das automatische Abbiegen.
    // Die Möglichkeiten stehen in road.xml schon in Zwifts Reihenfolge von links nach rechts, und die
    // Abbiegeart sagt Zwifts eigene Richtung: 263 links, 265 geradeaus, 262 rechts (an echten Fahrten
    // mit Zwifts Log abgeglichen). Beides ist zuverlässiger als ein Winkel aus der Straßenkurve, der an
    // flachen Gabelungen die Seiten vertauschen kann.
    const marks = markers.filter(m => byId.has(m.road)).map(m => ({road: m.road, fwd: m.fwd, id: m.id, win: m.win,
        opts: m.opts.map(o => ({to: o.to, toFwd: o.toFwd, at: o.at == null ? null : +o.at.toFixed(6), toAt: o.toAt ?? null, label: o.label, kind: o.kind || null}))}));
    const data = {stamp, world, roads: roads.filter(r => r.nodes.length >= 12), junctions: out, markers: marks};
    try { fs.mkdirSync(CACHE, {recursive: true}); fs.writeFileSync(cacheFile, JSON.stringify(data)); } catch { /* nur Zwischenspeicher */ }
    return data;
}

const loaded = new Map();
// Straßennetz einer Welt oder null (Zwift nicht installiert, Datei fehlt oder unlesbar)
export function worldRoads(world) {
    if (world == null) return null;
    if (!loaded.has(world)) {
        let d = null;
        try { d = build(world); } catch (e) { console.warn(`Straßennetz Welt ${world}:`, e.message); }
        if (d) d.byId = new Map(d.roads.map(r => [r.id, r]));
        loaded.set(world, d);
    }
    return loaded.get(world);
}

// Sportart dieses Servers: Rad (Standard) oder Laufen (Start mit --laufen). Ein Server je Sportart,
// sie wird beim Start einmal gesetzt.
let sportBit = 1;
export function setRunning(run) { sportBit = run ? 2 : 1; }
export const isRunning = () => sportBit === 2;

// Straße in der Sportart dieses Servers benutzbar? allowedSport ist ein Bitfeld: 1 Rad, 2 Laufen
// (3 beides); 4 kommt bei Wegen vor, die keine Radstraßen sind.
export const rideable = rd => rd.available && (rd.sport & sportBit) !== 0 && !rd.paddock;
