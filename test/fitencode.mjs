// Mini-Encoder für FIT-Dateien, nur für Tests (Gegenstück zu src/fit.mjs).
// encodeFit({start, records}) -> Buffer; start und t in ms, Felder wie bei readFit (lat/lon in Grad).
// Fehlende Felder werden als „ungültig“ geschrieben (0xFF bzw. 0xFFFF bzw. 0xFFFFFFFF).
const EPOCH = 631065600; // Sekunden von 1970-01-01 bis 1989-12-31T00:00:00Z

export function encodeFit({start, records = []}) {
    const body = [];
    const u8 = v => body.push(v & 0xFF);
    const u16 = v => { body.push(v & 0xFF, (v >>> 8) & 0xFF); };
    const u32 = v => { body.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF); };
    const secs = ms => Math.round(ms / 1000) - EPOCH;
    // Definition lokal 0: Nachricht 20 (record)
    body.push(0x40, 0, 0); u16(20);
    const fields = [[253, 4], [7, 2], [3, 1], [4, 1], [6, 2], [5, 4], [2, 2], [0, 4], [1, 4]];
    u8(fields.length);
    for (const [num, size] of fields) body.push(num, size, num <= 1 ? 0x85 : size === 4 ? 0x86 : size === 2 ? 0x84 : 0x02);
    // Position in Grad als sint32 (Semicircles); fehlend: 0x7FFFFFFF
    const semi = d => (d == null ? 0x7FFFFFFF : Math.round(d * 0x80000000 / 180) >>> 0);
    for (const r of records) {
        u8(0);
        u32(secs(r.t));
        u16(r.power ?? 0xFFFF);
        u8(r.hr ?? 0xFF);
        u8(r.cad ?? 0xFF);
        u16(r.speed == null ? 0xFFFF : Math.round(r.speed / 3.6 * 1000));
        u32(r.dist == null ? 0xFFFFFFFF : Math.round(r.dist * 100));
        u16(r.alt == null ? 0xFFFF : Math.round((r.alt + 500) * 5));
        u32(semi(r.lat));
        u32(semi(r.lon));
    }
    // Definition lokal 1 und Nachricht 18 (session) mit Startzeit
    body.push(0x41, 0, 0); u16(18); u8(1); body.push(2, 4, 0x86);
    u8(1); u32(secs(start));
    const head = Buffer.alloc(14);
    head[0] = 14; head[1] = 0x20; head.writeUInt16LE(2000, 2);
    head.writeUInt32LE(body.length, 4);
    head.write('.FIT', 8, 'ascii');
    return Buffer.concat([head, Buffer.from(body), Buffer.alloc(2)]);
}
