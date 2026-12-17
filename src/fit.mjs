// Leser für Zwifts FIT-Fahrtdateien (ohne Abhängigkeiten, nur lesen).
// Wertet „record“ (20, Sekundenwerte) und „session“ (18, Startzeit) aus.
import fs from 'node:fs';
import path from 'node:path';

const EPOCH = 631065600; // Sekunden von 1970-01-01 bis 1989-12-31T00:00:00Z (FIT-Zeit)
const bad = () => new Error('FIT');
const ms = t => (t + EPOCH) * 1000;

// Feld als vorzeichenlose Zahl lesen; Größe 1, 2 oder 4, sonst (Text, Felder) nicht auswertbar
function uint(buf, pos, size, le) {
    if (size === 1) return buf[pos] === 0xFF ? null : buf[pos];
    if (size === 2) { const v = le ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos); return v === 0xFFFF ? null : v; }
    if (size === 4) { const v = le ? buf.readUInt32LE(pos) : buf.readUInt32BE(pos); return v === 0xFFFFFFFF ? null : v; }
    return null;
}

// Position (sint32 in Semicircles) in Grad; ungültig (0x7FFFFFFF) oder fehlend: null.
// uint liest vorzeichenlos, daher hier das Vorzeichen herstellen.
function deg(v) {
    if (v == null || v === 0x7FFFFFFF) return null;
    return (v > 0x7FFFFFFF ? v - 0x100000000 : v) * 180 / 0x80000000;
}

// readFit(buf) -> {start, records: [{t, power?, hr?, cad?, speed? (km/h), dist? (m), alt? (m), lat?, lon? (Grad)}]}
export function readFit(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 14) throw bad();
    const hs = buf[0];
    if ((hs !== 12 && hs !== 14) || buf.toString('ascii', 8, 12) !== '.FIT') throw bad();
    const end = Math.min(buf.length, hs + buf.readUInt32LE(4));
    if (hs + buf.readUInt32LE(4) > buf.length) throw bad(); // abgeschnitten
    const defs = new Array(16).fill(null);
    const records = [];
    let sessionStart = null, lastTs = 0, pos = hs;
    try {
        while (pos < end) {
            const h = buf[pos++];
            let local, compressed = false, off = 0;
            if (h & 0x80) { compressed = true; local = (h >> 5) & 3; off = h & 0x1F; }
            else local = h & 0x0F;
            if (!compressed && (h & 0x40)) {
                // Definition
                pos++; // reserviert
                const le = buf[pos++] === 0;
                const global = le ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos); pos += 2;
                const n = buf[pos++];
                const fields = [];
                for (let i = 0; i < n; i++) { fields.push({num: buf[pos], size: buf[pos + 1]}); pos += 3; }
                let dev = 0;
                if (h & 0x20) { const nd = buf[pos++]; for (let i = 0; i < nd; i++) { dev += buf[pos + 1]; pos += 3; } }
                defs[local] = {le, global, fields, dev, size: fields.reduce((s, f) => s + f.size, 0) + dev};
                continue;
            }
            const d = defs[local];
            if (!d) throw bad();
            if (pos + d.size > end) throw bad();
            if (d.global !== 20 && d.global !== 18) { pos += d.size; continue; }
            const v = {};
            let p = pos;
            for (const f of d.fields) { v[f.num] = uint(buf, p, f.size, d.le); p += f.size; }
            pos += d.size;
            let ts = v[253] ?? null;
            if (compressed) { // 5-Bit-Zeitversatz zum letzten vollen Zeitstempel
                ts = (lastTs & ~0x1F) + off;
                if (off < (lastTs & 0x1F)) ts += 0x20;
            }
            if (ts != null) lastTs = ts;
            if (d.global === 18) { if (v[2] != null && sessionStart == null) sessionStart = ms(v[2]); continue; }
            if (ts == null) continue;
            const r = {t: ms(ts)};
            if (v[7] != null) r.power = v[7];
            if (v[3] != null) r.hr = v[3];
            if (v[4] != null) r.cad = v[4];
            const sp = v[73] ?? v[6]; // erweitertes Tempo geht vor
            if (sp != null) r.speed = sp * 3.6 / 1000;
            if (v[5] != null) r.dist = v[5] / 100;
            const al = v[78] ?? v[2];
            if (al != null) r.alt = al / 5 - 500;
            const lat = deg(v[0]), lon = deg(v[1]);
            if (lat != null && lon != null) { r.lat = lat; r.lon = lon; }
            records.push(r);
        }
    } catch (e) { throw bad(); }
    if (!records.length && sessionStart == null) throw bad();
    return {start: sessionStart ?? records[0].t, records};
}

// Alle *.fit im Ordner „Activities“ des Zwift-Datenordners, mit Änderungszeit (ms);
// null, wenn der Ordner fehlt oder nicht lesbar ist (nicht dasselbe wie „keine Dateien“)
export function fitFiles(zwiftDataDir) {
    const dir = path.join(zwiftDataDir, 'Activities');
    let names;
    try { names = fs.readdirSync(dir); } catch { return null; }
    const out = [];
    for (const n of names) {
        if (!/\.fit$/i.test(n)) continue;
        try { out.push({file: path.join(dir, n), mtime: fs.statSync(path.join(dir, n)).mtimeMs}); } catch {}
    }
    return out;
}
