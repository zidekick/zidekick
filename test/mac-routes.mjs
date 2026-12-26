// Künstliches WAD-Archiv für den Test. Weder Zwift-Dateien noch ein Konto sind nötig.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadMacRoutes} from '../src/routes.mjs';

function wad(name, xml) {
    const content = Buffer.from(xml);
    const data = Buffer.alloc(0x2000 + 0xc0 + Math.ceil(content.length / 64) * 64);
    data.write(name, 0x2004, 'latin1');
    data.writeUInt32LE(content.length, 0x2068);
    content.copy(data, 0x20c0);
    let crc = 0;
    for (const byte of data) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    const header = Buffer.alloc(0x100);
    header.write('ZWF!');
    header.writeUInt32LE((crc ^ -1) >>> 0, 0xf0);
    header.writeUInt32LE(data.length, 0xf8);
    const literal = Buffer.alloc(3);
    literal.writeUInt16LE(data.length, 1);
    return Buffer.concat([header, literal, data]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zidekick-mac-routes-'));
try {
    const install = path.join(tmp, 'install');
    const world = path.join(install, 'assets', 'Worlds', 'world1');
    fs.mkdirSync(world, {recursive: true});
    const entries = '<entry road="1" dir="1" time="0.1" x="0" y="0" z="0"/>' +
        '<entry road="1" dir="1" time="0.2" x="10000" y="0" z="0"/>' +
        '<entry road="2" dir="0" time="0.8" x="10000" y="0" z="10000"/>';
    const xml = '<route name="Example" nameHash="123" distanceInMeters="200" ascentInMeters="0" leadinDistanceInMeters="0"/>' +
        '<highrescheckpoint>' + entries + '</highrescheckpoint><checkpoint>' + entries + '</checkpoint>';
    fs.writeFileSync(path.join(world, 'data_1.wad'), wad('Worlds/world1/routes/routes0.xml', xml));
    const broken = path.join(install, 'assets', 'Worlds', 'world2');
    fs.mkdirSync(broken, {recursive: true});
    fs.writeFileSync(path.join(broken, 'data_1.wad'), 'invalid');
    const db = loadMacRoutes(install);
    const route = db.byHash.get(123);
    assert.equal(db.byWorld.size, 1);
    assert.equal(route.world, 1);
    assert.deepEqual(route.lap.road, [1, 1, 2]);
    assert.deepEqual(route.lap.seg, [0, 0, 1]);
    assert.deepEqual(route.lap.fwd, [1, 1, 0]);
    assert.equal(route.low.x.length, 3);
    assert.ok(Math.abs(route.lap.length - 20000) < 0.01);
    console.log('macOS route archive tests passed.');
} finally { fs.rmSync(tmp, {recursive: true, force: true}); }
