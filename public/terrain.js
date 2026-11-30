// Geländebild der Karte (gemeinsam für Navi und Routenplaner): Höhenstufen, Regionen und das feine
// Landraster in eigenen Farben, als Bild zum Hineinzeichnen in die Karte.
'use strict';
// Helle Farben im Stil von Google Maps (wie die Watopia-Vorlage): Wiese, Wald, Sand, Fels, Schnee
const RAMP = [[0, [214, 238, 218]], [0.15, [206, 234, 214]], [0.45, [190, 226, 199]], [0.7, [208, 222, 206]], [0.88, [218, 220, 222]], [1, [232, 234, 237]]];
// Grundfarben der Regionen (Reihenfolge wie BIOMES in src/terrain.mjs): Wüste, Dschungel, Vulkan, Wald, Stadt
const BIOME_RGB = [null, [248, 231, 199], [168, 218, 181], [205, 196, 192], [183, 223, 193], [232, 234, 237]];
// Klassen des feinen Landrasters (tools/make-watopia-land.mjs)
const LAND_RGB = {a: [156, 192, 249], b: [170, 218, 255], g: [206, 234, 214], h: [183, 223, 193], n: [254, 240, 213],
    d: [248, 231, 199], s: [240, 242, 244], r: [218, 221, 225], q: [196, 200, 205],
    m: [224, 234, 200], u: [232, 233, 236]}; // Heide/Moor, Ort (aus Zwifts Karten)
const SHORE = [138, 180, 248]; // Uferlinie: etwas kräftigeres Blau direkt am Land
function paintLand(t, world) {
    const {nx, nz, cls} = t, isWater = c => c === 97 || c === 98; // 'a', 'b'
    const cv = document.createElement('canvas'); cv.width = nx; cv.height = nz;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(nx, nz), px = img.data;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const o = j * nx + i, c = cls[o];
        let col = LAND_RGB[String.fromCharCode(c)] || LAND_RGB.g;
        if (isWater(c)) {
            // Küste sichtbar machen: Wasserzelle mit Land daneben bekommt die Uferfarbe
            let shore = false;
            for (let b = -1; b <= 1 && !shore; b++) for (let a = -1; a <= 1; a++) {
                const ii = i + a, jj = j + b;
                if (ii >= 0 && jj >= 0 && ii < nx && jj < nz && !isWater(cls[jj * nx + ii])) { shore = true; break; }
            }
            if (shore) col = SHORE;
        }
        px[o * 4] = col[0]; px[o * 4 + 1] = col[1]; px[o * 4 + 2] = col[2]; px[o * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    // Doppelt so fein und leicht weichgezeichnet ablegen: Küsten und Ufer werden so rund statt
    // treppig. Faktor 2 hält das Bild unter 16 Mio. Bildpunkten (Grenze mancher Mobilbrowser).
    const K = nx * nz * 4 <= 16e6 ? 2 : 1, big = document.createElement('canvas');
    big.width = nx * K; big.height = nz * K;
    const bctx = big.getContext('2d');
    bctx.imageSmoothingEnabled = true; bctx.imageSmoothingQuality = 'high';
    bctx.filter = `blur(${K * 0.5}px)`;
    bctx.drawImage(cv, 0, 0, big.width, big.height);
    return {world, cv: big, x0: t.x0, z0: t.z0, w: nx * t.cell, h: nz * t.cell, nx: big.width, nz: big.height, labels: t.labels || [], fine: true};
}
function paintTerrain(t, world) {
    if (!t || !t.nx) return null;
    if (t.land && t.cls) return paintLand(t, world);
    const cv = document.createElement('canvas'); cv.width = t.nx; cv.height = t.nz;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(t.nx, t.nz);
    // Farben nach Rang der Höhe verteilen: Die meisten Straßen liegen tief, bei linearer Skala
    // wäre fast alles eine Farbe.
    const hist = new Array(256).fill(0); let land = 0;
    for (let i = 0; i < t.h.length; i++) if (t.dist[i] < 255) { hist[t.h[i]]++; land++; }
    const rank = []; let acc = 0;
    for (let v = 0; v < 256; v++) { rank[v] = (acc + hist[v] / 2) / (land || 1); acc += hist[v]; }
    const SNOW = [226, 230, 234];
    if (t.cls) {
        // Welt mit festem Landraster: Klasse je Zelle in eigenen Farben, mit der Höhe schattiert.
        const BASE = {a: [156, 192, 249], b: [170, 218, 255], c: [190, 226, 255], // Wasser: tief, mittel, flach
            g: null, h: null, d: [248, 231, 199], e: [226, 206, 178],              // Gras (über Höhenfarben), Wüste, Wüstenfels
            s: [240, 242, 244], i: [222, 234, 242], n: [254, 240, 213],           // Schnee, Eis, Sand
            r: [211, 215, 220], v: [196, 186, 184]};                              // Fels, Vulkangestein
        for (let i = 0; i < t.h.length; i++) {
            const c = t.cls[i], known = t.dist[i] < 255, v = known ? rank[t.h[i]] * 0.75 + (t.h[i] / 255) * 0.25 : 0.3;
            let col = BASE[c];
            if (!col) {
                let k = 1; while (k < RAMP.length - 1 && RAMP[k][0] < v) k++;
                const [a, ca] = RAMP[k - 1], [b, cb] = RAMP[k], f = Math.min(1, Math.max(0, (v - a) / ((b - a) || 1)));
                col = [0, 1, 2].map(q => (ca[q] + f * (cb[q] - ca[q])) * (c === 'h' ? 0.82 : 1));
                const bio = t.biome[i] ? BIOME_RGB[t.biome[i]] : null;
                if (bio) { const wgt = t.bioW[i] / 255 * 0.8; col = col.map((q, n) => q + wgt * (bio[n] - q)); }
            } else if (c !== 'a' && c !== 'b' && c !== 'c' && known) {
                const s = 0.95 + 0.08 * v; col = col.map(q => Math.min(255, q * s));
            }
            for (let q = 0; q < 3; q++) img.data[i * 4 + q] = col[q];
            img.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        // Vergrößert und leicht weichgezeichnet ablegen: Die 60-m-Zellen ergeben sonst Treppenkanten.
        const K = 4, big = document.createElement('canvas'); big.width = t.nx * K; big.height = t.nz * K;
        const bctx = big.getContext('2d');
        bctx.imageSmoothingEnabled = true; bctx.imageSmoothingQuality = 'high';
        bctx.filter = 'blur(2.2px)';
        bctx.drawImage(cv, 0, 0, big.width, big.height);
        return {world, cv: big, x0: t.x0, z0: t.z0, w: t.nx * t.cell, h: t.nz * t.cell, nx: big.width, nz: big.height, labels: t.labels || []};
    }
    for (let i = 0; i < t.h.length; i++) {
        const abs = t.h[i] / 255, v = rank[t.h[i]] * 0.75 + abs * 0.25, d = t.dist[i] / 255;
        const bio = t.biome ? BIOME_RGB[t.biome[i]] : null;
        let k = 1; while (k < RAMP.length - 1 && RAMP[k][0] < v) k++;
        const [a, ca] = RAMP[k - 1], [b, cb] = RAMP[k], f = Math.min(1, Math.max(0, (v - a) / ((b - a) || 1)));
        const col = [0, 1, 2].map(c => ca[c] + f * (cb[c] - ca[c]));
        if (bio) {
            // Region: eigene Grundfarbe, mit der Höhe leicht aufgehellt, zum Rand hin ins Gelände übergehend
            const s = 0.82 + 0.4 * v, wgt = (t.bioW ? t.bioW[i] : 255) / 255;
            for (let c = 0; c < 3; c++) col[c] += wgt * (bio[c] * s - col[c]);
        }
        // Schnee in großer Höhe, unabhängig von der Region
        // (nur in Welten mit echten Bergen: mindestens 400 m Höhenunterschied)
        const snow = t.range > 40000 ? Math.min(1, Math.max(0, (abs - 0.42) / 0.25)) : 0;
        for (let c = 0; c < 3; c++) img.data[i * 4 + c] = Math.min(255, col[c] + snow * (SNOW[c] - col[c]));
        // Land läuft zur Küste hin weich aus
        img.data[i * 4 + 3] = d >= 1 ? 0 : Math.round(235 * Math.min(1, (1 - d) / 0.25));
    }
    ctx.putImageData(img, 0, 0);
    return {world, cv, x0: t.x0, z0: t.z0, w: t.nx * t.cell, h: t.nz * t.cell, nx: t.nx, nz: t.nz, labels: t.labels || []};
}

