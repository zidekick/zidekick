// Kleiner QR-Code-Erzeuger ohne Fremdbibliothek: Byte-Modus, Fehlerkorrektur M, Version 1–9
// (bis 180 Zeichen – reicht für Adressen wie https://192.168.178.20:9443).
// Läuft im Browser (Steuerung) und in Node (Selbsttest). Ablauf nach ISO/IEC 18004.

// Je Version: [Fehlerkorrektur-Bytes je Block, Blöcke Gruppe 1, Datenbytes je Block G1, Blöcke G2, Datenbytes G2]
const ECC_M = [null,
    [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];
const REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0];

// Rechnen im Galoisfeld GF(256), Polynom 0x11D
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;

function generator(n) {
    let g = [1];
    for (let i = 0; i < n; i++) {
        const next = new Array(g.length + 1).fill(0);
        for (let j = 0; j < g.length; j++) { next[j] ^= g[j]; next[j + 1] ^= mul(g[j], EXP[i]); }
        g = next;
    }
    return g;
}
function eccBytes(data, n) {
    const g = generator(n), rem = new Array(n).fill(0);
    for (const d of data) {
        const f = d ^ rem.shift(); rem.push(0);
        for (let j = 0; j < n; j++) rem[j] ^= mul(g[j + 1], f);
    }
    return rem;
}

export function qrMatrix(text) {
    const bytes = new TextEncoder().encode(text);
    let ver = 1;
    for (; ver <= 9; ver++) {
        const [, b1, d1, b2, d2] = ECC_M[ver];
        if (bytes.length + 2 <= b1 * d1 + b2 * d2) break; // 4 Bit Modus + 8 Bit Länge + Abschluss
    }
    if (ver > 9) throw new Error('Text zu lang für den QR-Code');
    const [ecLen, b1, d1, b2, d2] = ECC_M[ver], capacity = b1 * d1 + b2 * d2;

    // Bitfolge: Modus 0100, Länge, Bytes, Abschluss, auffüllen
    const bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(4, 4); put(bytes.length, 8); for (const b of bytes) put(b, 8);
    put(0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
    for (let p = 0; data.length < capacity; p++) data.push(p % 2 ? 0x11 : 0xEC);

    // In Blöcke teilen, Fehlerkorrektur anhängen, verschränken
    const blocks = [];
    for (let i = 0, at = 0; i < b1 + b2; i++) {
        const len = i < b1 ? d1 : d2, d = data.slice(at, at + len); at += len;
        blocks.push({d, e: eccBytes(d, ecLen)});
    }
    const code = [];
    for (let i = 0; i < Math.max(d1, d2); i++) for (const b of blocks) if (i < b.d.length) code.push(b.d[i]);
    for (let i = 0; i < ecLen; i++) for (const b of blocks) code.push(b.e[i]);

    const size = 17 + 4 * ver;
    const mod = Array.from({length: size}, () => new Array(size).fill(false));
    const fn = Array.from({length: size}, () => new Array(size).fill(false));
    const set = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true; };

    // Suchmuster mit Trennrand, Taktlinien, Ausrichtungsmuster
    for (const [fx, fy] of [[3, 3], [size - 4, 3], [3, size - 4]])
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
            const x = fx + dx, y = fy + dy;
            if (x < 0 || y < 0 || x >= size || y >= size) continue;
            const d = Math.max(Math.abs(dx), Math.abs(dy));
            set(x, y, d !== 2 && d !== 4);
        }
    for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const al = ALIGN[ver];
    for (const ay of al) for (const ax of al) {
        if ((ax === 6 && ay === 6) || (ax === 6 && ay === al[al.length - 1]) || (ax === al[al.length - 1] && ay === 6)) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
            set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    // Plätze für Format- und Versionsangabe reservieren
    const drawFormat = mask => {
        const v = (0 << 3) | mask; // Stufe M = 00
        let rem = v;
        for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
        const f = ((v << 10) | rem) ^ 0x5412, bit = i => ((f >>> i) & 1) === 1;
        for (let i = 0; i <= 5; i++) set(8, i, bit(i));
        set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
        for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
        for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
        for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
        set(8, size - 8, true);
    };
    drawFormat(0);
    if (ver >= 7) {
        let rem = ver;
        for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
        const v = (ver << 12) | rem;
        for (let i = 0; i < 18; i++) {
            const dark = ((v >>> i) & 1) === 1, a = size - 11 + i % 3, b = Math.floor(i / 3);
            set(a, b, dark); set(b, a, dark);
        }
    }

    // Daten im Zickzack von unten rechts einsetzen
    const total = code.length * 8 + REMAINDER[ver];
    for (let right = size - 1, i = 0; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
            const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
            if (fn[y][x] || i >= total) continue;
            mod[y][x] = i < code.length * 8 && ((code[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
            i++;
        }
    }

    // Maske mit der geringsten Strafpunktzahl wählen
    const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
        (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
        (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
    const apply = m => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x]; };
    let best = 0, bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
        apply(m); drawFormat(m);
        const s = penalty(mod, size);
        if (s < bestScore) { bestScore = s; best = m; }
        apply(m); // zurücknehmen
    }
    apply(best); drawFormat(best);
    return mod;
}

function penalty(m, n) {
    let s = 0, dark = 0;
    const line = get => {
        let run = 1;
        const seq = [];
        for (let i = 0; i < n; i++) {
            const v = get(i); seq.push(v);
            if (i > 0 && v === get(i - 1)) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else run = 1;
        }
        // Muster 1011101 mit 4 hellen Modulen davor oder dahinter
        for (let i = 0; i + 7 <= n; i++) {
            if (!(seq[i] && !seq[i + 1] && seq[i + 2] && seq[i + 3] && seq[i + 4] && !seq[i + 5] && seq[i + 6])) continue;
            const before = i >= 4 && !seq[i - 1] && !seq[i - 2] && !seq[i - 3] && !seq[i - 4];
            const after = i + 11 <= n && !seq[i + 7] && !seq[i + 8] && !seq[i + 9] && !seq[i + 10];
            if (before || after) s += 40;
        }
    };
    for (let y = 0; y < n; y++) line(x => m[y][x]);
    for (let x = 0; x < n; x++) line(y => m[y][x]);
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) s += 3;
    }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) dark++;
    s += 10 * Math.floor(Math.abs(dark * 100 / (n * n) - 50) / 5);
    return s;
}

// SVG mit 4 Modulen Ruhezone
export function qrSvg(text, px = 6) {
    const m = qrMatrix(text), n = m.length, q = 4, w = (n + 2 * q) * px;
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += `M${(x + q) * px} ${(y + q) * px}h${px}v${px}h-${px}z`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${w}" width="${w}" height="${w}" shape-rendering="crispEdges">` +
        `<rect width="${w}" height="${w}" fill="#ffffff"/><path d="${d}" fill="#000000"/></svg>`;
}
