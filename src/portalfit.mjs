// Formvergleich zweier Strecken in der Ebene (Climb Portal): Zwifts Portal-Kurven sind maßstabsgetreu,
// aber beliebig gedreht (manche gespiegelt). Die OSM-Strecke desselben Anstiegs wird per Ähnlichkeits-
// transformation (Drehung, ggf. Spiegelung, Maßstab, Verschiebung) bestmöglich auf Zwifts Kurve gelegt.
// Punkte: Arrays [[x, y], …] in beliebiger, aber gleicher Einheit.

// n Punkte in gleichen Abständen entlang der Polylinie
export function resample(pts, n) {
    const s = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = s.at(-1), out = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
        const d = L * k / (n - 1);
        while (j < pts.length - 2 && s[j + 1] < d) j++;
        const f = (d - s[j]) / ((s[j + 1] - s[j]) || 1);
        out.push([pts[j][0] + f * (pts[j + 1][0] - pts[j][0]), pts[j][1] + f * (pts[j + 1][1] - pts[j][1])]);
    }
    return out;
}
export const lengthOf = pts => pts.reduce((a, p, i) => i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0);

// Beste Abbildung von B auf A (gleich viele, einander entsprechende Punkte):
// A ≈ s·R·M·B + t, M = Spiegelung der y-Achse, falls mirror. Ergebnis {c, d, mirror, tx, ty, scale, rms}
// mit c = s·cos, d = s·sin; Anwenden siehe apply(). rigid: Maßstab fest 1 (nur Drehung, Spiegelung, Verschiebung).
export function procrustes(A, B, mirror = false, rigid = false) {
    const n = A.length;
    const Bm = mirror ? B.map(([x, y]) => [x, -y]) : B;
    let ax = 0, ay = 0, bx = 0, by = 0;
    for (let i = 0; i < n; i++) { ax += A[i][0]; ay += A[i][1]; bx += Bm[i][0]; by += Bm[i][1]; }
    ax /= n; ay /= n; bx /= n; by /= n;
    let sxx = 0, sxy = 0, bb = 0;
    for (let i = 0; i < n; i++) {
        const px = Bm[i][0] - bx, py = Bm[i][1] - by, qx = A[i][0] - ax, qy = A[i][1] - ay;
        sxx += px * qx + py * qy; sxy += px * qy - py * qx; bb += px * px + py * py;
    }
    let c = sxx / (bb || 1), d = sxy / (bb || 1);
    if (rigid) { const h = Math.hypot(c, d) || 1; c /= h; d /= h; }
    const f = {c, d, mirror, tx: ax - (c * bx - d * by), ty: ay - (d * bx + c * by), scale: Math.hypot(c, d)};
    let e = 0;
    for (let i = 0; i < n; i++) { const [x, y] = apply(f, B[i]); e += (x - A[i][0]) ** 2 + (y - A[i][1]) ** 2; }
    f.rms = Math.sqrt(e / n);
    return f;
}
export function apply(f, [x, y]) {
    if (f.mirror) y = -y;
    return [f.c * x - f.d * y + f.tx, f.d * x + f.c * y + f.ty];
}

// Zwifts Weltkoordinaten (x, z) sind gegenüber Ost/Nord gespiegelt (geprüft an allen eindeutig passenden
// Anstiegen); eine nur ungespiegelt passende OSM-Strecke ist eine andere Straße.
export const ZWIFT_MIRROR = true;
// Strecke B (z. B. OSM, Start→Gipfel) auf Strecke A (Zwift, Start→Gipfel) legen: beide in n gleiche
// Stücke geteilt; mirror null: normal und gespiegelt versucht, das bessere Ergebnis.
export function fitCurves(A, B, n = 200, mirror = null) {
    const a = resample(A, n), b = resample(B, n);
    if (mirror !== null) return procrustes(a, b, mirror);
    const p = procrustes(a, b, false), q = procrustes(a, b, true);
    return p.rms <= q.rms ? p : q;
}

// Abstand von Punkten zu einer Polylinie, über ein Raster beschleunigt
export function polyIndex(pts, cell = 100) {
    const grid = new Map(), key = (i, j) => i * 100003 + j;
    for (let k = 0; k + 1 < pts.length; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
        for (let i = Math.floor(Math.min(ax, bx) / cell) - 1; i <= Math.floor(Math.max(ax, bx) / cell) + 1; i++)
            for (let j = Math.floor(Math.min(ay, by) / cell) - 1; j <= Math.floor(Math.max(ay, by) / cell) + 1; j++) {
                const g = grid.get(key(i, j)); if (g) g.push(k); else grid.set(key(i, j), [k]);
            }
    }
    // nächster Punkt auf der Linie (bis zu `far` Meter, sonst far)
    return (x, y, far = 400) => {
        let best = far, bp = null;
        const ci = Math.floor(x / cell), cj = Math.floor(y / cell), r = Math.ceil(far / cell);
        for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (const k of grid.get(key(i, j)) || []) {
            const [ax, ay] = pts[k], [bx, by] = pts[k + 1], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), px = ax + t * dx, py = ay + t * dy, d = Math.hypot(x - px, y - py);
            if (d < best) { best = d; bp = [px, py]; }
        }
        return {d: best, p: bp};
    };
}
// Mittlerer Abstand beider Linien zueinander (je 200 Punkte, in beide Richtungen)
export function lineRms(A, B) {
    const ia = polyIndex(A), ib = polyIndex(B);
    let e = 0, n = 0;
    for (const [x, y] of resample(A, 200)) { e += ib(x, y, 1000).d ** 2; n++; }
    for (const [x, y] of resample(B, 200)) { e += ia(x, y, 1000).d ** 2; n++; }
    return Math.sqrt(e / n);
}
// Feinanpassung (ICP): B so verschieben/drehen, dass seine Punkte den nächsten Punkten auf A folgen
export function icp(A, B, f0, rounds = 8, rigid = false) {
    let f = f0;
    const ia = polyIndex(A), bs = resample(B, 300);
    for (let r = 0; r < rounds; r++) {
        const src = [], dst = [];
        for (const p of bs) { const q = apply(f, p), m = ia(q[0], q[1], 600); if (m.p) { src.push(p); dst.push(m.p); } }
        if (src.length < 50) break;
        f = procrustes(dst, src, f.mirror, rigid);
    }
    return f;
}

// Gummituch für Anstiege, die Zwift nur ungefähr nachgebaut hat (Kehren gestaucht, Geraden gestreckt):
// Punkte der OSM-Strecke B (schon grob auf Zwifts Linie A gelegt) den Punkten auf A zuordnen, in
// Fahrtrichtung und ohne Rücksprünge (Dynamic Time Warping, je etwa `step` Meter). An Anfang und Ende
// darf ein Stück von A übrig bleiben (die echte Strecke ist oft etwas kürzer als Zwifts Anstieg);
// jeder ausgelassene Meter kostet so viel wie ein Meter Abstand. Ergebnis: B-Punkte und ihre Ziele auf A.
export function matchLines(A, B, step = 25) {
    const a = resample(A, Math.max(2, Math.ceil(lengthOf(A) / step) + 1)), b = resample(B, Math.max(2, Math.ceil(lengthOf(B) / step) + 1));
    const n = b.length, m = a.length, sa = lengthOf(A) / (m - 1);
    const D = new Float64Array(n * m), from = new Uint8Array(n * m); // 0 Start, 1 diagonal, 2 B weiter, 3 A weiter
    const c = (i, j) => Math.hypot(b[i][0] - a[j][0], b[i][1] - a[j][1]);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        let best = i ? Infinity : j * sa, k = 0; // Zeile 0: beliebiger Einstieg auf A, ausgelassener Anfang kostet
        if (i && j && D[(i - 1) * m + j - 1] < best) { best = D[(i - 1) * m + j - 1]; k = 1; }
        if (i && D[(i - 1) * m + j] < best) { best = D[(i - 1) * m + j]; k = 2; }
        if (j && D[i * m + j - 1] < best) { best = D[i * m + j - 1]; k = 3; }
        D[i * m + j] = best + c(i, j); from[i * m + j] = k;
    }
    let j = 0;
    for (let q = 1; q < m; q++) if (D[(n - 1) * m + q] + (m - 1 - q) * sa < D[(n - 1) * m + j] + (m - 1 - j) * sa) j = q;
    const sum = b.map(() => [0, 0, 0]);
    for (let i = n - 1; ; ) {
        const s = sum[i]; s[0] += a[j][0]; s[1] += a[j][1]; s[2]++;
        const k = from[i * m + j];
        if (k === 0) break;
        if (k !== 3) i--;
        if (k !== 2) j--;
    }
    return {src: b, dst: sum.map(([x, y, k]) => [x / k, y / k])};
}
// Verschiebungsfeld aus Punktpaaren (src → dst): nahe der Strecke wie die nächsten Paare (Gewicht
// 1/(d² + h²)²), mit wachsendem Abstand immer schwächer (halb so stark nach R Metern). Ausgewertet auf
// einem Raster (Zellen `cell` Meter, bei Bedarf berechnet) und dazwischen linear – stetig, ohne Sprünge.
export function warpField(src, dst, {h = 10, R = 1000, cell = 10} = {}) {
    const dx = src.map((p, i) => dst[i][0] - p[0]), dy = src.map((p, i) => dst[i][1] - p[1]);
    const grid = new Map();
    const node = (i, j) => {
        const key = i * 1000003 + j;
        let v = grid.get(key);
        if (v) return v;
        const x = i * cell, y = j * cell;
        let sw = 0, sx = 0, sy = 0, dmin = Infinity;
        for (let k = 0; k < src.length; k++) {
            const d2 = (src[k][0] - x) ** 2 + (src[k][1] - y) ** 2, w = 1 / (d2 + h * h) ** 2;
            sw += w; sx += w * dx[k]; sy += w * dy[k];
            if (d2 < dmin) dmin = d2;
        }
        const g = 1 / (1 + dmin / (R * R));
        v = [g * sx / sw, g * sy / sw];
        grid.set(key, v);
        return v;
    };
    const warp = ([x, y]) => {
        const fi = x / cell, fj = y / cell, i = Math.floor(fi), j = Math.floor(fj), u = fi - i, t = fj - j;
        const p00 = node(i, j), p10 = node(i + 1, j), p01 = node(i, j + 1), p11 = node(i + 1, j + 1);
        return [x + (1 - t) * ((1 - u) * p00[0] + u * p10[0]) + t * ((1 - u) * p01[0] + u * p11[0]),
            y + (1 - t) * ((1 - u) * p00[1] + u * p10[1]) + t * ((1 - u) * p01[1] + u * p11[1])];
    };
    warp.max = Math.max(...dx.map((v, k) => Math.hypot(v, dy[k])));
    return warp;
}
