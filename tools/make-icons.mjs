// Erzeugt die App-Symbole (public/icon-192.png, icon-512.png) in den Farben der App: heller Grund,
// Strecke als Ring (orange = offen, blau = gefahren, wie auf der Karte), dunkler Richtungspfeil.
// Aufruf: node tools/make-icons.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';

const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const v of buf) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };

function icon(size) {
    const S = 3, n = size * S; // dreifach überabtasten für glatte Kanten
    const inTri = (px, py, a, b, c) => {
        const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
        const d1 = s([px, py], a, b), d2 = s([px, py], b, c), d3 = s([px, py], c, a);
        return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    };
    const color = (x, y) => { // x, y in 0..1
        const dx = x - 0.5, dy = y - 0.5, r = Math.hypot(dx, dy);
        // Pfeil nach oben rechts, mit Kerbe hinten
        const rot = (px, py) => { const a = -Math.PI / 4, c = Math.cos(a), s = Math.sin(a); return [0.5 + px * c - py * s, 0.5 + px * s + py * c]; };
        const tip = rot(0, -0.2), l = rot(-0.14, 0.15), m = rot(0, 0.07), rr = rot(0.14, 0.15);
        // Farben wie in der App: --ink #3c4043, --done #1a73e8, --todo #f06418, --panel #ffffff
        if (inTri(x, y, tip, l, m) || inTri(x, y, tip, m, rr)) return [60, 64, 67];
        if (r > 0.27 && r < 0.35) return Math.atan2(dy, dx) > -0.2 && Math.atan2(dy, dx) < 1.9 ? [26, 115, 232] : [240, 100, 24]; // gefahren / offen
        return [255, 255, 255];
    };
    const raw = Buffer.alloc((size * 3 + 1) * size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let r = 0, g = 0, b = 0;
            for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) { const c = color((x * S + sx + 0.5) / n, (y * S + sy + 0.5) / n); r += c[0]; g += c[1]; b += c[2]; }
            const o = y * (size * 3 + 1) + 1 + x * 3;
            raw[o] = r / (S * S); raw[o + 1] = g / (S * S); raw[o + 2] = b / (S * S);
        }
    }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const size of [192, 512]) {
    fs.writeFileSync(new URL(`../public/icon-${size}.png`, import.meta.url), icon(size));
    console.log(`icon-${size}.png geschrieben`);
}
