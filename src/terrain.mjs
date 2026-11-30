// Geländebild einer Welt, abgeleitet aus den Straßen (eigene Darstellung, keine Zwift-Grafik).
// Für jede Rasterzelle:
//   h     Höhe als abstandsgewichtetes Mittel der Straßenpunkte in der Nähe (0..255)
//   dist  Abstand zur nächsten Straße relativ zu deren "Landbreite" (0 = an der Straße, 255 = Wasser)
//   biome Region aus worlds.mjs (0 = keine)
// Land entsteht rund um die Straßen. Hoch gelegene Straßen bekommen mehr Land um sich (Bergland),
// Straßen auf Meereshöhe wenig (Küste). Straßen unter dem Meeresspiegel erzeugen kein Land.

export const BIOMES = ['', 'desert', 'jungle', 'volcano', 'forest', 'city'];
const MAX_REACH = 220000; // höchstens 2,2 km Land um eine Straße

function quantile(sorted, q) {
    return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

// Welt mit Landraster (data/land, siehe landbuild.mjs): Land, Wasser und Regionen stehen fest. Aus den Straßen kommt
// nur noch die Höhe dazu (für die Schattierung), soweit Straßen in der Nähe sind.
function fromLand(layer, pts) {
    const {x0, z0, cell, nx, nz, cls} = layer.land;
    const R = 120000; // Höhe bis 1,2 km neben einer Straße übernehmen
    const key = (bx, bz) => bx * 100003 + bz;
    const buckets = new Map();
    let minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
        const k = key(Math.floor(p.x / R), Math.floor(p.z / R));
        let b = buckets.get(k);
        if (!b) buckets.set(k, b = []);
        b.push(p);
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const anchors = layer.anchors.filter(a => a.biome === 'jungle' || a.biome === 'forest' || a.biome === 'city');
    const h = new Array(nx * nz).fill(0), dist = new Array(nx * nz).fill(255);
    const biome = new Array(nx * nz).fill(0), bioW = new Array(nx * nz).fill(0);
    for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
            const c = cls[j * nx + i];
            if (c === 'a' || c === 'b' || c === 'c') continue; // Wasser
            const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
            const bx = Math.floor(x / R), bz = Math.floor(z / R);
            let sw = 0, sh = 0, best = Infinity;
            for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
                for (const p of buckets.get(key(bx + a, bz + b)) || []) {
                    const d = Math.hypot(p.x - x, p.z - z);
                    if (d > R) continue;
                    best = Math.min(best, d);
                    const w = 1 / (d * d + 4e6);
                    sw += w; sh += w * p.y;
                }
            }
            if (sw > 0) {
                h[j * nx + i] = Math.round((sh / sw - minY) / ((maxY - minY) || 1) * 255);
                dist[j * nx + i] = Math.min(254, Math.round(best / R * 254));
            }
            let bio = 0, bioBest = Infinity;
            for (const p of anchors) {
                const d = Math.hypot(p.x - x, p.z - z) / p.r;
                if (d < 1 && d < bioBest) { bioBest = d; bio = BIOMES.indexOf(p.biome); }
            }
            if (bio > 0) { biome[j * nx + i] = bio; bioW[j * nx + i] = Math.round(255 * Math.min(1, (1 - bioBest) / 0.5)); }
        }
    }
    return {x0, z0, cell, nx, nz, cls, h, dist, biome, bioW, labels: layer.labels, range: Math.round(maxY - minY)};
}

export function buildTerrain(routes, layer = {anchors: [], labels: []}, size = 220) {
    const pts = [], seen = new Set();
    for (const r of routes) {
        if (/Climb Portal/.test(r.name)) continue; // Portal-Anstiege liegen außerhalb der Welt
        for (const t of [r.low, r.leadin]) {
            if (!t) continue;
            const step = t === r.low ? 1 : 10; // Anfahrt liegt fein vor: ausdünnen
            for (let i = 0; i < t.x.length; i += step) {
                // Viele Routen teilen sich Straßen: je 60-m-Feld und 10 m Höhe nur ein Punkt
                const k = `${Math.round(t.x[i] / 6000)},${Math.round(t.z[i] / 6000)},${Math.round(t.y[i] / 1000)}`;
                if (seen.has(k)) continue;
                seen.add(k);
                pts.push({x: t.x[i], z: t.z[i], y: t.y[i]});
            }
        }
    }
    if (!pts.length) return null;
    if (layer.land && layer.land.file) {
        // Feines Landraster: Die Seite lädt es selbst (/api/land/N) und färbt es ein.
        const {x0, z0, cell, nx, nz} = layer.land;
        return {x0, z0, cell, nx, nz, land: true, labels: layer.labels};
    }
    if (layer.land) return fromLand(layer, pts);
    const ys = pts.map(p => p.y).sort((a, b) => a - b);
    const sea = quantile(ys, 0.08);           // Meeresspiegel: knapp unter den tiefsten Uferstraßen
    const minY = ys[0], maxY = quantile(ys, 0.995);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const under = [];
    for (const p of pts) {
        // Landbreite wächst mit der Höhe über dem Meer
        p.reach = p.y < sea - 400 ? 0 : Math.min(MAX_REACH, 20000 + Math.max(0, p.y - sea) * 6);
        if (p.reach === 0) under.push(p);
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    const pad = 120000;
    minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
    const cell = Math.max((maxX - minX) / size, (maxZ - minZ) / size, 5000);
    const nx = Math.ceil((maxX - minX) / cell), nz = Math.ceil((maxZ - minZ) / cell);
    const B = MAX_REACH;
    const key = (bx, bz) => bx * 100003 + bz;
    const bucketOf = list => {
        const m = new Map();
        for (const p of list) {
            const k = key(Math.floor(p.x / B), Math.floor(p.z / B));
            let b = m.get(k);
            if (!b) m.set(k, b = []);
            b.push(p);
        }
        return m;
    };
    const roadB = bucketOf(pts), anchorB = bucketOf(layer.anchors);
    const h = new Array(nx * nz).fill(0), dist = new Array(nx * nz).fill(255), biome = new Array(nx * nz).fill(0), bioW = new Array(nx * nz).fill(0);
    for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
            const x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell;
            const bx = Math.floor(x / B), bz = Math.floor(z / B);
            let sw = 0, sh = 0, best = Infinity, bio = 0, bioBest = Infinity;
            for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
                const k = key(bx + a, bz + c);
                for (const p of roadB.get(k) || []) {
                    if (!p.reach) continue;
                    const d = Math.hypot(p.x - x, p.z - z);
                    if (d > p.reach) continue;
                    best = Math.min(best, d / p.reach);
                    const w = 1 / (d * d + 4e6); // +20 m, damit einzelne Punkte nicht alles bestimmen
                    sw += w; sh += w * p.y;
                }
                for (const p of anchorB.get(k) || []) {
                    const d = Math.hypot(p.x - x, p.z - z) / p.r;
                    if (d < 1 && d < bioBest) { bioBest = d; bio = BIOMES.indexOf(p.biome); }
                }
            }
            if (sw > 0) {
                const y = Math.min(maxY, sh / sw);
                h[j * nx + i] = Math.round((y - minY) / ((maxY - minY) || 1) * 255);
                dist[j * nx + i] = Math.min(254, Math.round(best * 254));
                biome[j * nx + i] = Math.max(0, bio);
                // Stärke der Region: voll im Kern, zum Rand hin auslaufend
                bioW[j * nx + i] = bio > 0 ? Math.round(255 * Math.min(1, (1 - bioBest) / 0.5)) : 0;
            }
        }
    }
    const labels = [...layer.labels];
    if (layer.underwater && under.length > 20) {
        const cx = under.reduce((s, p) => s + p.x, 0) / under.length, cz = under.reduce((s, p) => s + p.z, 0) / under.length;
        labels.push({name: layer.underwater, x: Math.round(cx), z: Math.round(cz), kind: 'water'});
    }
    return {x0: minX, z0: minZ, cell, nx, nz, h, dist, biome, bioW, labels, range: Math.round(maxY - minY)};
}
