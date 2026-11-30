// Liest Zwifts Archivdateien (*.wad, Kennung "ZWF!") aus dem Installationsordner (nur lesend).
// Aufbau nach der öffentlichen Beschreibung im Projekt zwift-utils (gitlab.com/r3dey3/zwift-utils):
//   Kopf 0x100 Bytes, darin bei 0xF0 Prüfsumme, Version, Größe entpackt, Größe gepackt (je uint32).
//   Danach ein LZ77-ähnlicher Datenstrom. Entpackt: ab 0x2000 Einträge mit 0xC0 Bytes Kopf
//   (Name ab +4, Größe bei +0x68), die Daten folgen, jeweils auf 64 Bytes aufgefüllt.
import fs from 'node:fs';

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });

export function unpackWad(buf) {
    if (buf.toString('latin1', 0, 4) !== 'ZWF!') throw new Error('keine Zwift-Archivdatei');
    const sig = buf.readUInt32LE(0xf0), size = buf.readUInt32LE(0xf8);
    const src = buf.subarray(0x100), out = Buffer.alloc(size + 0x10000);
    let ip = 0, op = 0;
    const lit = n => { src.copy(out, op, ip, ip + n); ip += n; op += n; };
    const run = () => { let n = src[ip++]; if (n) n += 2; else { n = src[ip] | (src[ip + 1] << 8); ip += 2; } lit(n); };
    run();
    while (ip < src.length) {
        const b0 = src[ip], kind = b0 & 0xe0;
        let len, off, next;
        if (kind < 0xc0) { len = (b0 >> 5) + 4; off = src[ip + 1] | ((b0 & 0xc) << 6); next = b0 & 3; ip += 2; }
        else if (kind === 0xc0) { len = (b0 & 0x1f) + 4; next = src[ip + 1] & 3; off = src[ip + 2] | ((src[ip + 1] & 0xfc) << 6); ip += 3; }
        else {
            const hi = 16 * (b0 & 0x10);
            if (b0 & 0xf) { len = (b0 & 0xf) + 3; next = src[ip + 1] & 3; off = src[ip + 2] | (((src[ip + 1] & 0xfc) | hi) << 6); ip += 3; }
            else if (src[ip + 1]) { len = src[ip + 1] + 18; next = src[ip + 2] & 3; off = src[ip + 3] | (((src[ip + 2] & 0xfc) | hi) << 6); ip += 4; }
            else { len = (src[ip + 2] << 8) | src[ip + 3]; next = src[ip + 4] & 3; off = src[ip + 5] | (((src[ip + 4] & 0xfc) | hi) << 6); ip += 6; }
        }
        if (!off || off > op || op + len > out.length) throw new Error('Archiv beschädigt');
        for (let i = 0; i < len; i++, op++) out[op] = out[op - off];
        if (next !== 3 && ip < src.length) { if (next) lit(next); else run(); }
    }
    const data = out.subarray(0, op);
    let c = 0;
    for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8);
    if (op !== size || ((c ^ -1) >>> 0) !== sig) throw new Error('Archiv: Prüfsumme stimmt nicht');
    return data;
}

// Einträge des entpackten Archivs: [{name, data}]
export function wadEntries(data) {
    const list = [];
    for (let p = 0x2000; p + 0xc0 <= data.length;) {
        const name = data.toString('latin1', p + 4, p + 0x64).replace(/\0[\s\S]*$/, '');
        if (!name) break;
        const size = data.readUInt32LE(p + 0x68);
        list.push({name, data: data.subarray(p + 0xc0, p + 0xc0 + size)});
        p += 0xc0 + size + (size % 0x40 ? 0x40 - size % 0x40 : 0);
    }
    return list;
}

export function readWadFile(file, name) {
    const e = wadEntries(unpackWad(fs.readFileSync(file))).find(x => x.name.toLowerCase() === name.toLowerCase());
    return e ? e.data : null;
}
