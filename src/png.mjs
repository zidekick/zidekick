// Kleiner PNG-Leser ohne Abhängigkeiten (8 Bit je Kanal; Graustufen, RGB, RGBA, Palette).
// Liefert {width, height, data} mit data als RGBA-Bytes.
import fs from 'node:fs';
import zlib from 'node:zlib';

export function readPng(file) {
    const buf = fs.readFileSync(file);
    if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file}: kein PNG`);
    let off = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0, palette = null, trns = null;
    const idat = [];
    while (off < buf.length) {
        const len = buf.readUInt32BE(off), kind = buf.toString('latin1', off + 4, off + 8), body = buf.subarray(off + 8, off + 8 + len);
        if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
        else if (kind === 'PLTE') palette = body;
        else if (kind === 'tRNS') trns = body;
        else if (kind === 'IDAT') idat.push(body);
        else if (kind === 'IEND') break;
        off += 12 + len;
    }
    const ch = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[type];
    if (interlace || (depth !== 8 && !(depth < 8 && ch === 1))) throw new Error(`${file}: Tiefe ${depth}, Interlace ${interlace} nicht unterstützt`);
    const raw = zlib.inflateSync(Buffer.concat(idat)), stride = Math.ceil(width * ch * depth / 8), bpp = Math.max(1, ch * depth / 8);
    const rows = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
        const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride, px = rows;
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[dst - stride + x] : 0, c = x >= bpp && y ? px[dst - stride + x - bpp] : 0;
            let v = raw[src + x];
            if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
            else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
            px[dst + x] = v & 255;
        }
    }
    // Weniger als 8 Bit je Bildpunkt: auf ein Byte je Bildpunkt auspacken
    let px = rows;
    if (depth < 8) {
        px = Buffer.alloc(width * height);
        const per = 8 / depth, mask = (1 << depth) - 1, scale = type === 0 ? 255 / mask : 1;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const byte = rows[y * stride + Math.floor(x / per)], shift = 8 - depth * (x % per + 1);
            px[y * width + x] = ((byte >> shift) & mask) * scale;
        }
    }
    const data = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        let r, g, b, al = 255;
        if (type === 3) { const k = px[i]; r = palette[k * 3]; g = palette[k * 3 + 1]; b = palette[k * 3 + 2]; if (trns && k < trns.length) al = trns[k]; }
        else if (type === 0 || type === 4) { r = g = b = px[i * ch]; if (type === 4) al = px[i * ch + 1]; }
        else { r = px[i * ch]; g = px[i * ch + 1]; b = px[i * ch + 2]; if (type === 6) al = px[i * ch + 3]; }
        data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = al;
    }
    return {width, height, data};
}
