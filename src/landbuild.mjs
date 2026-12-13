// Baut für jede Welt ein feines Landraster aus Zwifts eigenen Übersichtskarten, die mit Zwift
// installiert werden (data\Noesis\Blend_Data\Resources\Worlds\worldN\*.png). Die Karten liegen
// als Kacheln vor, ohne Angabe, wo sie liegen. Die Lage wird deshalb an Zwifts Straßen gemessen:
// Die Straßen sind auf den Kacheln dunkelgrau eingezeichnet; gesucht sind Drehung, Maßstab und
// Versatz, bei denen möglichst viele Routenpunkte auf diesen Straßen landen.
//
// Übernommen wird nur, WO Wasser, Wiese, Wald, Sand, Fels, Schnee und Ort liegen (eine Klasse je
// Zelle), nicht die Grafik. Das Raster wird auf dem Rechner des Nutzers aus seiner eigenen
// Zwift-Installation erzeugt und in data/land/ abgelegt (worldN-land.gz und worldN.json); es ist
// nicht Teil des Projekts. Damit das schnell geht, liegt die einmal gemessene Lage der Kacheln
// (Drehung, Maßstab, Versatz: eigene Messwerte, keine Zwift-Daten) in src/landfit.json. Passt sie
// nicht mehr (andere Kacheln nach einem Zwift-Update), wird neu gesucht (rund 30 s je Welt).
//
// ZIDEKICK startet das beim Start im Hintergrund selbst. Von Hand:
//   node src/landbuild.mjs [Welt ...] [--zwift <Zwift-Ordner>] [--zwift-daten <Datenordner>] [--out <Ordner>] [--neu] [--debug <Ordner>]
//   --neu  Lage aller Kacheln neu suchen und in src/landfit.json speichern (nach einem Zwift-Update)
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readPng} from './png.mjs';
import {loadRoutes} from './routes.mjs';
import {findDataDir} from './zwiftpaths.mjs';
import {zwiftInstallDir} from './worldroads.mjs';
import {standardDataDir} from './datadir.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const LAND_DIR = path.join(standardDataDir(), 'land');
const FIT_FILE = path.join(ROOT, 'src', 'landfit.json');
const VERSION = 1;
let MAPS = null, DEBUG = null;
const mapsDir = zwift => path.join(zwift, 'data/Noesis/Blend_Data/Resources/Worlds');
const MAX_CELLS = 6e6;

// --- Farben der Zwift-Karten -> Klassen ---------------------------------------------------
// a Meer (tief)   b Wasser (Küste, Flüsse, Seen)   g Wiese   m Heide/Moor   h Wald
// n Sand/Strand   d Wüste   s Schnee/Eis   r Fels   u Ort/befestigte Fläche
// Straßen und Symbole bleiben offen ('?') und werden aus der Umgebung aufgefüllt.
const PALETTE = [
    ['a', 0x0884e4], ['a', 0x28a0dc], ['b', 0x2cc0c0], ['b', 0xacd8d8],
    ['g', 0x7c9838], ['g', 0x7c9834], ['g', 0x789834], ['g', 0x80944c],
    ['m', 0xa8a438], ['m', 0xaca838], ['h', 0x548c60],
    ['n', 0xd4a070], ['d', 0xf09c74], ['r', 0xa8643c], ['r', 0xa0887c], ['r', 0xc0aca8], ['r', 0x7c7874],
    ['r', 0xa86c6c], ['r', 0x946868], ['s', 0x90b0c8],
    ['u', 0xb8b8b8], ['u', 0xa8a8a8], ['u', 0x949494], ['u', 0xc8c8c8], ['u', 0xa4a4a4], ['u', 0xb0b0b0],
    ['u', 0xc0c0c0], ['u', 0xc4c4c4], ['u', 0xb4b4b4], ['u', 0xbcbcbc], ['u', 0xacacac], ['u', 0x989898],
    ['u', 0x9c9c9c], ['u', 0xa0a0a0], ['u', 0xbcc0bc], ['u', 0x909090], ['u', 0x242c38], ['u', 0x242834], ['u', 0x7888a4],
].map(([c, v]) => [c, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
const Q = 63; // '?'
function classOf(r, g, b) {
    let best = Q, bd = 14 * 14 * 3;
    for (const [c, cr, cg, cb] of PALETTE) {
        const d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2;
        if (d < bd) { bd = d; best = c.charCodeAt(0); }
    }
    return best;
}
const isRoad = (r, g, b) => Math.abs(r - g) < 12 && Math.abs(g - b) < 12 && r >= 0x40 && r <= 0x7c;

// --- FFT für die Korrelation --------------------------------------------------------------
function fft1(re, im, inv) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = 2 * Math.PI / len * (inv ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const a = i + k, b = a + len / 2;
                const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
                const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
            }
        }
    }
}
function fft2(re, im, S, inv) {
    const r = new Float64Array(S), i = new Float64Array(S);
    for (let y = 0; y < S; y++) {
        r.set(re.subarray(y * S, y * S + S)); i.set(im.subarray(y * S, y * S + S));
        fft1(r, i, inv);
        re.set(r, y * S); im.set(i, y * S);
    }
    for (let x = 0; x < S; x++) {
        for (let y = 0; y < S; y++) { r[y] = re[y * S + x]; i[y] = im[y * S + x]; }
        fft1(r, i, inv);
        for (let y = 0; y < S; y++) { re[y * S + x] = r[y]; im[y * S + x] = i[y]; }
    }
}

// --- Geometrie ----------------------------------------------------------------------------
// 8 Lagen: Achsen tauschen und spiegeln. Grundlage wie in der App: z nach rechts, x nach oben.
function orient(o, x, z) {
    const swap = o & 4, su = o & 1 ? -1 : 1, sv = o & 2 ? -1 : 1;
    return swap ? [su * x, sv * z] : [su * z, -sv * x];
}
function unorient(o, u, v) { // Umkehrung von orient
    const swap = o & 4, su = o & 1 ? -1 : 1, sv = o & 2 ? -1 : 1;
    return swap ? {x: u * su, z: v * sv} : {z: u * su, x: -v * sv};
}

function routePoints(routes) {
    const pts = [], seen = new Set();
    for (const r of routes) {
        if (/Climb Portal/.test(r.name)) continue;
        for (const t of [r.lap, r.leadin]) {
            if (!t) continue;
            for (let i = 0; i < t.x.length; i++) {
                const k = `${Math.round(t.x[i] / 1500)},${Math.round(t.z[i] / 1500)}`; // je 15 m ein Punkt
                if (seen.has(k)) continue;
                seen.add(k); pts.push([t.x[i], t.z[i]]);
            }
        }
    }
    return pts;
}

// Straßenmaske einer Kachel, verkleinert auf n x n (Anteil Straße je Block, leicht verbreitert)
function roadMask(tile, n) {
    const f = tile.width / n, m = new Float64Array(n * n);
    for (let y = 0; y < tile.height; y++) for (let x = 0; x < tile.width; x++) {
        const o = (y * tile.width + x) * 4, d = tile.data;
        if (isRoad(d[o], d[o + 1], d[o + 2])) m[Math.floor(y / f) * n + Math.floor(x / f)] += 1;
    }
    const out = new Float64Array(n * n), need = Math.max(1, f * 0.5);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        let v = 0;
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
            const xx = x + a, yy = y + b;
            if (xx >= 0 && yy >= 0 && xx < n && yy < n) v = Math.max(v, Math.min(1, m[yy * n + xx] / need) * (a || b ? 0.6 : 1));
        }
        out[y * n + x] = v;
    }
    return out;
}

// Beste Lage (Versatz) für Drehung o und Maßstab s (Rasterpunkte je cm) per FFT-Korrelation
function bestOffset(pts, o, s, mask, n, maskFFT) {
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    const pp = pts.map(([x, z]) => { const [u, v] = orient(o, x, z); return [u * s, v * s]; });
    for (const [u, v] of pp) { minU = Math.min(minU, u); minV = Math.min(minV, v); maxU = Math.max(maxU, u); maxV = Math.max(maxV, v); }
    const W = Math.ceil(maxU - minU) + 1, H = Math.ceil(maxV - minV) + 1;
    let S = 1; while (S < n + Math.max(W, H)) S <<= 1;
    const P = new Uint8Array(W * H);
    for (const [u, v] of pp) P[Math.floor(v - minV) * W + Math.floor(u - minU)] = 1;
    const re = new Float64Array(S * S), im = new Float64Array(S * S);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (P[y * W + x]) re[y * S + x] = 1;
    fft2(re, im, S, false);
    const F = maskFFT(S);
    for (let k = 0; k < S * S; k++) { // conj(P) * M
        const a = re[k], b = -im[k], c = F.re[k], d = F.im[k];
        re[k] = a * c - b * d; im[k] = a * d + b * c;
    }
    fft2(re, im, S, true);
    // Punkte im Kachelfenster je Versatz: Summentabelle über P
    const sum = new Int32Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sum[(y + 1) * (W + 1) + x + 1] = P[y * W + x] + sum[y * (W + 1) + x + 1] + sum[(y + 1) * (W + 1) + x] - sum[y * (W + 1) + x];
    const box = (x0, y0, x1, y1) => { // [x0,x1) x [y0,y1), geklemmt
        x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1);
        return x1 <= x0 || y1 <= y0 ? 0 : sum[y1 * (W + 1) + x1] - sum[y0 * (W + 1) + x1] - sum[y1 * (W + 1) + x0] + sum[y0 * (W + 1) + x0];
    };
    let best = {score: -Infinity};
    for (let ty = -H + 1; ty < n; ty++) for (let tx = -W + 1; tx < n; tx++) {
        const k = ((ty + S) % S) * S + ((tx + S) % S);
        const hits = re[k] / (S * S);
        if (hits < 3) continue;
        const inside = box(-tx, -ty, n - tx, n - ty);
        const score = hits - 0.6 * (inside - hits);
        if (score > best.score) best = {score, hits, inside, tx, ty};
    }
    // Rasterpunkt = (u*s - minU) + tx
    return {...best, o, s, offU: best.tx - minU, offV: best.ty - minV};
}

function maskFFTCache(mask, n) {
    const cache = new Map();
    return S => {
        if (!cache.has(S)) {
            const re = new Float64Array(S * S), im = new Float64Array(S * S);
            for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) re[y * S + x] = mask[y * n + x];
            fft2(re, im, S, false);
            cache.set(S, {re, im});
        }
        return cache.get(S);
    };
}

// Feinabgleich in voller Auflösung: Maßstab und Versatz so, dass möglichst viele Punkte auf Straße liegen
function refine(pts, fit, tile, roadFull) {
    const W = tile.width;
    const score = (s, ou, ov) => {
        let hits = 0, inside = 0;
        for (const [x, z] of pts) {
            const [u, v] = orient(fit.o, x, z);
            const px = Math.round(u * s + ou), py = Math.round(v * s + ov);
            if (px < 0 || py < 0 || px >= W || py >= tile.height) continue;
            inside++; hits += roadFull[py * W + px];
        }
        return hits - 0.6 * (inside - hits);
    };
    let {s, ou, ov} = fit, cur = score(s, ou, ov);
    for (const step of [8, 4, 2, 1, 0.5]) {
        let moved = true;
        while (moved) {
            moved = false;
            for (const [ds, du, dv] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
                // Maßstab um den Kachelmittelpunkt ändern, damit sich Versatz und Maßstab nicht vermischen
                const ns = s * (1 + ds * step * 0.0015), c = W / 2;
                const nu = c + (ou - c) * ns / s + du * step, nv = c + (ov - c) * ns / s + dv * step;
                const v = score(ns, nu, nv);
                if (v > cur + 1e-9) { cur = v; s = ns; ou = nu; ov = nv; moved = true; }
            }
        }
    }
    return {...fit, s, ou, ov, score: cur};
}

function fullRoad(tile) {
    const W = tile.width, H = tile.height, r = new Uint8Array(W * H), d = tile.data;
    for (let i = 0; i < W * H; i++) if (isRoad(d[i * 4], d[i * 4 + 1], d[i * 4 + 2])) r[i] = 1;
    const out = new Float32Array(W * H); // 1 auf der Straße, 0,7 direkt daneben
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let v = r[y * W + x];
        if (!v) for (let b = -1; b <= 1 && !v; b++) for (let a = -1; a <= 1; a++) {
            const xx = x + a, yy = y + b;
            if (xx >= 0 && yy >= 0 && xx < W && yy < H && r[yy * W + xx]) { v = 0.7; break; }
        }
        out[y * W + x] = v;
    }
    return out;
}

// --- Ablauf je Welt -----------------------------------------------------------------------
function fitTile(tile, pts, prior) {
    const n = 256, f = tile.width / n;
    const mask = roadMask(tile, n), mf = maskFFTCache(mask, n);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    const E = Math.max(maxX - minX, maxZ - minZ);
    let cands = [];
    if (prior) {
        // Lage und Maßstab bekannt (gleich große Felder): nur noch der Versatz
        for (const k of [1, 0.5, 2]) cands.push([prior.o, prior.s * tile.width / prior.width * k / f]);
    } else {
        for (let o = 0; o < 8; o++) for (let i = 0; i < 36; i++) cands.push([o, n * 0.25 * Math.pow(12, i / 35) / E]);
    }
    let best = {score: -Infinity};
    for (const [o, s] of cands) {
        if (E * s > 3 * n) continue;
        const b = bestOffset(pts, o, s, mask, n, mf);
        if (b.score > best.score) best = b;
    }
    if (!best.hits) return null;
    // auf volle Auflösung umrechnen und verfeinern
    const fit = refine(pts, {o: best.o, s: best.s * f, ou: best.offU * f, ov: best.offV * f}, tile, fullRoad(tile));
    let hits = 0, inside = 0;
    const road = fullRoad(tile);
    for (const [x, z] of pts) {
        const [u, v] = orient(fit.o, x, z), px = Math.round(u * fit.s + fit.ou), py = Math.round(v * fit.s + fit.ov);
        if (px < 0 || py < 0 || px >= tile.width || py >= tile.height) continue;
        inside++; if (road[py * tile.width + px] >= 0.7) hits++;
    }
    return {...fit, width: tile.width, inside, hits, quality: inside ? hits / inside : 0};
}

function writePng(file, W, H, rgba) {
    const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
    const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
    const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
    const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(H, 4); ih[8] = 8; ih[9] = 6;
    const raw = Buffer.alloc((W * 4 + 1) * H);
    for (let y = 0; y < H; y++) rgba.copy ? rgba.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4) : raw.set(rgba.subarray(y * W * 4, (y + 1) * W * 4), y * (W * 4 + 1) + 1);
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

// Gemessene Lage wiederverwenden, wenn dieselben Kacheln (Name und Größe) da sind und die
// Routenpunkte weiter so gut auf den Straßen liegen wie beim Messen.
function knownTiles(dir, files, known, pts) {
    if (!known || !known.length) return null;
    const tiles = [];
    for (const k of known) {
        if (!files.includes(k.file)) return null;
        const tile = readPng(path.join(dir, k.file));
        if (tile.width !== k.width || tile.height !== k.height) return null;
        const fit = {o: k.o, s: k.s, ou: k.ou, ov: k.ov, quality: k.quality};
        if (k.quality >= 0.5) { // mit Straßen ausgerichtet: nachprüfen
            const road = fullRoad(tile);
            let hits = 0, inside = 0;
            for (const [x, z] of pts) {
                const [u, v] = orient(fit.o, x, z), px = Math.round(u * fit.s + fit.ou), py = Math.round(v * fit.s + fit.ov);
                if (px < 0 || py < 0 || px >= tile.width || py >= tile.height) continue;
                inside++; if (road[py * tile.width + px] >= 0.7) hits++;
            }
            if (inside >= 25 && hits / inside < k.quality - 0.1) return null;
        }
        tiles.push({file: k.file, tile, fit});
    }
    console.log(`  Lage von ${tiles.length} Kacheln aus src/landfit.json`);
    return tiles;
}

function buildWorld(world, routes, known) {
    const dir = path.join(MAPS, `world${world}`);
    if (!fs.existsSync(dir)) { console.log(`Welt ${world}: keine Karte`); return; }
    const pts = routePoints(routes);
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort((a, b) => (a === 'map.png' ? -1 : b === 'map.png' ? 1 : a.localeCompare(b)));
    const reused = knownTiles(dir, files, known, pts);
    const tiles = reused || [], rest = [];
    let prior = null;
    if (!reused) for (const f of files) {
        const tile = readPng(path.join(dir, f));
        if (tile.width < 256) { rest.push({file: f, tile}); continue; }
        const t0 = Date.now();
        const fit = fitTile(tile, pts, prior);
        // Gut, wenn die meisten Punkte auf Straße liegen. Mit sehr vielen Treffern genügt weniger
        // (New York: Hochstraßen sind auf der Karte anders gezeichnet).
        const ok = fit && fit.hits >= 25 && (fit.quality >= 0.55 || (fit.hits >= 400 && fit.quality >= 0.45));
        console.log(`  ${f} ${tile.width}px: ${fit ? `Lage ${fit.o}, ${(1 / fit.s / 100).toFixed(2)} m/px, ${fit.hits}/${fit.inside} Punkte auf Straße (${(fit.quality * 100).toFixed(0)} %)` : 'keine Straßen'} ${ok ? '' : '– über die Kanten'} [${((Date.now() - t0) / 1000).toFixed(1)} s]`);
        if (!ok) { rest.push({file: f, tile}); continue; }
        if (!prior) prior = fit;
        tiles.push({file: f, tile, fit});
    }
    if (!tiles.length) { console.log(`Welt ${world}: keine Kachel ließ sich ausrichten`); return null; }
    const open = rest.filter(r => !placeOnGrid(r, tiles, pts) && !placeOutside(r, tiles, pts, prior));
    for (const r of open) placeByEdges(r, tiles);
    // Ausdehnung aller Kacheln in Weltkoordinaten; Zellgröße nach der feinsten Kachel
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, fine = Infinity;
    for (const {tile, fit} of tiles) {
        for (const [u, v] of [[0, 0], [tile.width, 0], [0, tile.height], [tile.width, tile.height]]) {
            const p = unorient(fit.o, (u - fit.ou) / fit.s, (v - fit.ov) / fit.s);
            x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
        }
        fine = Math.min(fine, 1 / fit.s);
    }
    let cell = Math.max(400, Math.round(fine / 100) * 100);
    while (((x1 - x0) / cell) * ((z1 - z0) / cell) > MAX_CELLS) cell += 100;
    const nx = Math.floor((x1 - x0) / cell), nz = Math.floor((z1 - z0) / cell);
    x0 = Math.round(x0); z0 = Math.round(z0);
    console.log(`  Raster ${nx} x ${nz} Zellen zu ${cell / 100} m`);
    // feinste Kachel zuerst
    tiles.sort((a, b) => b.fit.s - a.fit.s);
    const cls = new Uint8Array(nx * nz).fill(Q), BG = 'a'.charCodeAt(0);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
        let c = Q, covered = false;
        for (const {tile, fit} of tiles) {
            const [u, v] = orient(fit.o, x, z), px = u * fit.s + fit.ou, py = v * fit.s + fit.ov;
            if (px < 0 || py < 0 || px >= tile.width || py >= tile.height) continue;
            covered = true;
            // häufigste Klasse in der Umgebung der Zelle (bis 3 x 3 Bildpunkte)
            const r = Math.max(0, Math.min(1, Math.floor(cell * fit.s / 2))), count = {};
            for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
                const xx = Math.floor(px) + a, yy = Math.floor(py) + b;
                if (xx < 0 || yy < 0 || xx >= tile.width || yy >= tile.height) continue;
                const o = (yy * tile.width + xx) * 4, k = classOf(tile.data[o], tile.data[o + 1], tile.data[o + 2]);
                if (k !== Q) count[k] = (count[k] || 0) + 1;
            }
            let bn = 0;
            for (const [k, nn] of Object.entries(count)) if (nn > bn) { bn = nn; c = +k; }
            break;
        }
        cls[j * nx + i] = covered ? c : Q; // nicht abgedeckt: wie die nächste bekannte Fläche
    }
    fillGaps(cls, nx, nz);
    dryRoads(cls, nx, nz, pts, x0, z0, cell);
    const stat = {};
    for (const c of cls) { const k = String.fromCharCode(c); stat[k] = (stat[k] || 0) + 1; }
    console.log('  Klassen:', Object.entries(stat).map(([k, v]) => `${k} ${(v / cls.length * 100).toFixed(1)} %`).join(', '));
    if (DEBUG) debugImage(world, cls, nx, nz, pts, {x0, z0, cell});
    return {x0, z0, cell, nx, nz, cls, tiles: tiles.map(({file, tile, fit}) => ({file, width: tile.width, height: tile.height,
        o: fit.o, s: fit.s, ou: fit.ou, ov: fit.ov, quality: +fit.quality.toFixed(3)}))};
}

// Unter der Strecke kein Wasser: Neokyo zeichnet Straßen blau-neon, das liest sich wie Kanal.
// Wasserzellen unter Routenpunkten bekommen die häufigste Landklasse aus der Umgebung (±3 Zellen);
// ist ringsum nur Wasser (Brücke übers Meer), bleibt es Wasser.
function dryRoads(cls, nx, nz, pts, x0, z0, cell) {
    const A = 97, B = 98, fix = [];
    for (const [x, z] of pts) {
        const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
            const ii = i + a, jj = j + b;
            if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
            const c = cls[jj * nx + ii];
            if (c !== A && c !== B) continue;
            const count = {};
            for (let q = -3; q <= 3; q++) for (let p = -3; p <= 3; p++) {
                const iii = ii + p, jjj = jj + q;
                if (iii < 0 || jjj < 0 || iii >= nx || jjj >= nz) continue;
                const k = cls[jjj * nx + iii];
                if (k !== A && k !== B && k !== Q) count[k] = (count[k] || 0) + 1;
            }
            let best = 0, bn = 0;
            for (const [k, n] of Object.entries(count)) if (n > bn) { bn = n; best = +k; }
            if (bn >= 6) fix.push(jj * nx + ii, best);
        }
    }
    for (let k = 0; k < fix.length; k += 2) cls[fix[k]] = fix[k + 1];
    console.log(`  ${fix.length / 2} Wasserzellen unter der Strecke zu Land`);
}

// Randkachel als gleich großes Feld neben der Hauptkachel: Alle Nachbarfelder (bis zwei weit)
// durchprobieren und das nehmen, auf dem die Routenpunkte auf den eingezeichneten Straßen liegen.
// Hilft, wenn die freie Suche an wenigen oder anders gezeichneten Straßen scheitert (Makuri).
function placeOnGrid(r, tiles, pts) {
    const {tile} = r, main = tiles[0].fit, o = main.o;
    const size = tiles[0].tile.width / main.s;            // Feldgröße in cm
    const U0 = -main.ou / main.s, V0 = -main.ov / main.s;  // Ecke der Hauptkachel (gedrehtes System)
    const s = tile.width / size, road = fullRoad(tile);
    const occupied = (u, v) => tiles.some(({tile: t, fit}) => {
        const px = u * fit.s + fit.ou, py = v * fit.s + fit.ov;
        return px >= 0 && py >= 0 && px < t.width && py < t.height;
    });
    let best = null;
    for (let gi = -2; gi <= 2; gi++) for (let gj = -2; gj <= 2; gj++) {
        const u0 = U0 + gi * size, v0 = V0 + gj * size;
        if (occupied(u0 + size / 2, v0 + size / 2)) continue;
        let fit = {o, s, ou: -u0 * s, ov: -v0 * s};
        let hits = 0, inside = 0;
        for (const [x, z] of pts) {
            const [u, v] = orient(o, x, z), px = Math.round(u * s + fit.ou), py = Math.round(v * s + fit.ov);
            if (px < 0 || py < 0 || px >= tile.width || py >= tile.height) continue;
            inside++; if (road[py * tile.width + px] >= 0.7) hits++;
        }
        if (process.env.GRID_DEBUG) console.log(`    ${r.file} Feld (${gi}, ${gj}): ${hits}/${inside}`);
        if (inside < 20) continue;
        if (!best || hits / inside > best.q) best = {q: hits / inside, hits, inside, fit, gi, gj};
    }
    if (!best || best.q < 0.5) return false;
    // Feinabgleich (die Felder sind nicht immer auf den Bildpunkt genau bündig)
    const fit = refine(pts, best.fit, tile, fullRoad(tile));
    let hits = 0, inside = 0;
    for (const [x, z] of pts) {
        const [u, v] = orient(o, x, z), px = Math.round(u * fit.s + fit.ou), py = Math.round(v * fit.s + fit.ov);
        if (px < 0 || py < 0 || px >= tile.width || py >= tile.height) continue;
        inside++; if (road[py * tile.width + px] >= 0.7) hits++;
    }
    const q = inside ? hits / inside : 0;
    if (q < 0.6) return false;
    tiles.push({file: r.file, tile, fit: {...fit, quality: q}});
    console.log(`  ${r.file} ${tile.width}px: als Feld (${best.gi}, ${best.gj}) neben der Hauptkachel, ${hits}/${inside} Punkte auf Straße (${(q * 100).toFixed(0)} %)`);
    return true;
}

// Randkachel nur mit den Routenpunkten ausrichten, die noch keine Kachel abdeckt: Die Punkte unter
// der Hauptkachel locken die freie Suche sonst auf falsche Lagen (Makuri: Inseln im Westen).
function placeOutside(r, tiles, pts, prior) {
    const covered = (x, z) => tiles.some(({tile: t, fit}) => {
        const [u, v] = orient(fit.o, x, z), px = u * fit.s + fit.ou, py = v * fit.s + fit.ov;
        return px >= 0 && py >= 0 && px < t.width && py < t.height;
    });
    const out = pts.filter(([x, z]) => !covered(x, z));
    if (out.length < 30) return false;
    const fit = fitTile(r.tile, out, prior);
    if (process.env.GRID_DEBUG && fit) console.log(`    ${r.file} frei mit ${out.length} Außenpunkten: ${(1 / fit.s / 100).toFixed(2)} m/px, ${fit.hits}/${fit.inside}`);
    if (!fit || fit.hits < 30 || fit.quality < 0.6) return false;
    // Die Kachel darf die schon belegten Flächen nicht überwiegend überdecken
    const {tile} = r; let over = 0, n = 0;
    for (let y = 0; y < tile.height; y += 32) for (let x = 0; x < tile.width; x += 32) {
        const p = unorient(fit.o, (x - fit.ou) / fit.s, (y - fit.ov) / fit.s);
        n++; if (covered(p.x, p.z)) over++;
    }
    if (over / n > 0.5) return false;
    tiles.push({file: r.file, tile, fit});
    console.log(`  ${r.file} ${tile.width}px: über die Strecken außerhalb ausgerichtet, ${(1 / fit.s / 100).toFixed(2)} m/px, ${fit.hits}/${fit.inside} Punkte auf Straße (${(fit.quality * 100).toFixed(0)} %)`);
    return true;
}

// Kachel ohne Straßen an die schon ausgerichteten anlegen: gleiche Drehung, gleiche Feldgröße wie
// eine vorhandene Kachel, Kanten bündig. Gewählt wird die Lage, an der die Flächen über die
// gemeinsamen Kanten am besten weiterlaufen.
function placeByEdges(r, tiles) {
    const {tile} = r, o = tiles[0].fit.o;
    const pxClass = (t, px, py) => {
        const xx = Math.floor(px), yy = Math.floor(py);
        if (xx < 0 || yy < 0 || xx >= t.width || yy >= t.height) return null;
        const k = (yy * t.width + xx) * 4;
        return classOf(t.data[k], t.data[k + 1], t.data[k + 2]);
    };
    // Lage einer Kachel im gedrehten System: u = (px - ou) / s
    const boxes = tiles.map(({tile: t, fit}) => ({t, fit, u0: -fit.ou / fit.s, v0: -fit.ov / fit.s, du: t.width / fit.s, dv: t.height / fit.s}));
    const covering = (u, v) => boxes.find(b => u >= b.u0 && v >= b.v0 && u < b.u0 + b.du && v < b.v0 + b.dv);
    let best = null;
    for (const size of new Set(boxes.map(b => Math.round(b.du)))) {
        const us = new Set(), vs = new Set();
        for (const b of boxes) {
            for (const u of [b.u0 - size, b.u0, b.u0 + b.du - size, b.u0 + b.du]) us.add(Math.round(u));
            for (const v of [b.v0 - size, b.v0, b.v0 + b.dv - size, b.v0 + b.dv]) vs.add(Math.round(v));
        }
        for (const u0 of us) for (const v0 of vs) {
            if (covering(u0 + size / 2, v0 + size / 2)) continue; // Mitte schon belegt
            const s = tile.width / size;
            let same = 0, n = 0, land = 0; // land: übereinstimmende Randpunkte, die nicht Wasser sind
            // Rand abtasten: Klasse am Kachelrand gegen die Klasse knapp außerhalb (in einer vorhandenen Kachel)
            for (let k = 0; k < 400; k++) {
                const f = (k % 100 + 0.5) / 100, side = Math.floor(k / 100);
                const [eu, ev, ou, ov] = side === 0 ? [f, 0, 0, -1] : side === 1 ? [f, 1, 0, 1] : side === 2 ? [0, f, -1, 0] : [1, f, 1, 0];
                const u = u0 + eu * size, v = v0 + ev * size, eps = size * 0.004;
                const b = covering(u + ou * eps, v + ov * eps);
                if (!b) continue;
                const inner = pxClass(tile, Math.min(tile.width - 1, eu * tile.width - ou * 1.5), Math.min(tile.height - 1, ev * tile.height - ov * 1.5));
                const outer = pxClass(b.t, (u + ou * eps) * b.fit.s + b.fit.ou, (v + ov * eps) * b.fit.s + b.fit.ov);
                if (inner == null || outer == null || inner === Q || outer === Q) continue;
                n++; if (inner === outer) { same++; if (inner !== 97 && inner !== 98) land++; }
            }
            // Nur Meer an der Kante sagt nichts über die Lage: Es muss Land über die Kante laufen.
            if (n < 60 || land < 30) continue;
            const score = same / n;
            if (!best || score > best.score) best = {score, n, u0, v0, s};
        }
    }
    if (best && best.score >= 0.9) {
        tiles.push({file: r.file, tile, fit: {o, s: best.s, ou: -best.u0 * best.s, ov: -best.v0 * best.s, quality: best.score}});
        console.log(`  ${r.file} ${tile.width}px: an den Kanten angelegt (${(best.score * 100).toFixed(0)} % stimmen über ${best.n} Randpunkte)`);
    } else {
        console.log(`  ${r.file} ${tile.width}px: keine passende Lage${best ? ` (beste ${(best.score * 100).toFixed(0)} %)` : ''}, übersprungen`);
    }
}

// Offene Zellen (Straßen, Symbole, nicht abgedeckte Flächen) bekommen die Klasse der nächsten
// bekannten Zelle: zwei Durchläufe über das Raster (Abstandstransformation mit Mitnahme der Klasse).
function fillGaps(cls, nx, nz) {
    const N = nx * nz, dist = new Float32Array(N), src = new Uint8Array(N);
    for (let o = 0; o < N; o++) { if (cls[o] === Q) dist[o] = Infinity; else src[o] = cls[o]; }
    const relax = (o, oo, w) => { if (dist[oo] + w < dist[o]) { dist[o] = dist[oo] + w; src[o] = src[oo]; } };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const o = j * nx + i;
        if (i > 0) relax(o, o - 1, 1);
        if (j > 0) { relax(o, o - nx, 1); if (i > 0) relax(o, o - nx - 1, 1.414); if (i < nx - 1) relax(o, o - nx + 1, 1.414); }
    }
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
        const o = j * nx + i;
        if (i < nx - 1) relax(o, o + 1, 1);
        if (j < nz - 1) { relax(o, o + nx, 1); if (i < nx - 1) relax(o, o + nx + 1, 1.414); if (i > 0) relax(o, o + nx - 1, 1.414); }
    }
    for (let o = 0; o < N; o++) cls[o] = dist[o] === Infinity ? 'g'.charCodeAt(0) : src[o];
}

const DEBUG_RGB = {a: [156, 192, 249], b: [170, 218, 255], g: [206, 234, 214], m: [222, 232, 196], h: [183, 223, 193], n: [254, 240, 213],
    d: [248, 231, 199], s: [240, 242, 244], r: [211, 215, 220], u: [232, 234, 237]};
function debugImage(world, cls, nx, nz, pts, g) {
    // Bild in Kartenlage (z nach rechts, x nach oben), Routenpunkte rot
    const W = nz, H = nx, px = Buffer.alloc(W * H * 4);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const c = DEBUG_RGB[String.fromCharCode(cls[j * nx + i])] || [255, 0, 255], o = ((nx - 1 - i) * W + j) * 4;
        px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
    }
    for (const [x, z] of pts) {
        const i = Math.floor((x - g.x0) / g.cell), j = Math.floor((z - g.z0) / g.cell);
        if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
        const o = ((nx - 1 - i) * W + j) * 4; px[o] = 220; px[o + 1] = 30; px[o + 2] = 30;
    }
    fs.mkdirSync(DEBUG, {recursive: true});
    writePng(path.join(DEBUG, `world${world}.png`), W, H, px);
}

// Kennung der Kacheln einer Welt (Name, Größe, Änderungszeit): Ändert Zwift sie, wird neu erzeugt.
function stampOf(world) {
    const dir = path.join(MAPS, `world${world}`);
    try {
        return VERSION + ':' + fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort()
            .map(f => { const st = fs.statSync(path.join(dir, f)); return `${f}/${st.size}/${Math.round(st.mtimeMs)}`; }).join(',');
    } catch { return null; }
}

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

// Erzeugt die fehlenden oder veralteten Landraster in outDir. Liefert die Welten, die neu sind.
// zwift: Programmordner mit den Karten, data: Datenordner mit den Routen (ohne Angabe: übliche Orte)
export function buildLand({zwift, data = findDataDir().dir, worlds = null, outDir = LAND_DIR, refit = false, debug = null} = {}) {
    if (!zwift || !fs.existsSync(mapsDir(zwift))) { console.log('Keine Zwift-Installation mit Übersichtskarten gefunden'); return []; }
    MAPS = mapsDir(zwift); DEBUG = debug;
    const fits = readJson(FIT_FILE) || {};
    const list = worlds && worlds.length ? worlds
        : fs.readdirSync(MAPS).map(d => +(d.match(/^world(\d+)$/) || [])[1]).filter(Boolean).sort((a, b) => a - b);
    const done = [];
    fs.mkdirSync(outDir, {recursive: true});
    let db = null; // Routen erst laden, wenn eine Welt neu zu erzeugen ist
    for (const w of list) {
        const stamp = stampOf(w);
        if (!stamp) continue;
        const jsonFile = path.join(outDir, `world${w}.json`), old = readJson(jsonFile);
        if (!refit && old && old.stamp === stamp && (!old.land || fs.existsSync(path.join(outDir, `world${w}-land.gz`)))) continue;
        // Ohne Raster (keine Routen, Kacheln passen nicht): vermerken, damit nicht jeder Start neu sucht
        const none = () => fs.writeFileSync(jsonFile, JSON.stringify({stamp, land: null}));
        if (!db && !data) throw new Error('Keine Zwift-Daten mit Routen gefunden (--zwift-daten <Ordner>)');
        db ||= loadRoutes(data);
        if (!db.byWorld.has(w)) { none(); continue; }
        console.log(`Welt ${w}:`);
        const known = refit ? null : fits[w] || old?.land?.tiles;
        const res = buildWorld(w, db.byWorld.get(w) || [], known);
        if (!res) { none(); continue; }
        const file = `world${w}-land.gz`;
        fs.writeFileSync(path.join(outDir, file), zlib.gzipSync(res.cls, {level: 9}));
        fs.writeFileSync(jsonFile, JSON.stringify({stamp, land: {x0: res.x0, z0: res.z0, cell: res.cell, nx: res.nx, nz: res.nz, file, source: 'zwift-map', tiles: res.tiles}}));
        console.log(`  geschrieben: ${path.join(outDir, file)} (${(fs.statSync(path.join(outDir, file)).size / 1024).toFixed(0)} KB)`);
        if (refit) fits[w] = res.tiles;
        done.push(w);
    }
    if (refit && done.length) fs.writeFileSync(FIT_FILE, JSON.stringify(fits, null, 1) + '\n');
    return done;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const opt = k => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
    const flag = k => { const i = args.indexOf(k); return i >= 0 ? (args.splice(i, 1), true) : false; };
    const zwift = opt('--zwift') || zwiftInstallDir();
    const data = opt('--zwift-daten') || undefined;
    const outDir = path.resolve(opt('--out') || LAND_DIR), debug = opt('--debug'), refit = flag('--neu');
    const done = buildLand({zwift, data, worlds: args.map(Number).filter(Boolean), outDir, refit, debug});
    console.log(done.length ? `Fertig: Welt ${done.join(', ')}` : 'Alles aktuell');
}
