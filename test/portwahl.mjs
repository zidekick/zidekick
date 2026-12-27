// Prüft die Portwahl: Standard, Ausweichen bei einem fremden Programm, Merken in port.json, Erkennen eines
// laufenden ZIDEKICK (auch nach Sportart getrennt) und das Festlegen in der Steuerung (/api/port).
// Nur Testordner und Testports. Aufruf: node test/portwahl.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {ROOT, checker} from './replay.mjs';
import {choosePort, isZidekick, portFree, readSavedPort, portFile} from '../src/portwahl.mjs';

const {check, abort, report} = checker('Portwahl');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-port-'));
const BASE = +(process.env.ZK_TEST_PORT || 8900) + 10; // eigene Testports, nie 8787/8788
const servers = [];
const listen = (port, handler) => new Promise((ok, fail) => {
    const s = http.createServer(handler);
    s.once('error', fail);
    s.listen(port, '127.0.0.1', () => { servers.push(s); ok(s); });
});
const json = body => (req, res) => { res.writeHead(200, {'Content-Type': 'application/json'}); res.end(JSON.stringify(body)); };
// Nachgestellte Lage: welche Ports belegt sind und wo ZIDEKICK läuft
const fake = ({busy = [], zk = {}}) => ({
    portFree: async p => !busy.includes(p) && !(p in zk),
    isZidekick: async (p, kind) => p in zk && (!kind || zk[p] === kind),
});
let srv;
try {
    const dir = path.join(tmp, 'a');
    let r = await choosePort({explicit: 9123, kind: 'ride', dataDir: dir, check: fake({busy: [9123]})});
    check(r.port === 9123 && r.explicit && !fs.existsSync(portFile(dir)), '--port: genau dieser Port, nichts gemerkt');
    r = await choosePort({kind: 'ride', dataDir: dir, check: fake({})});
    check(r.port === 8787 && !r.moved && !fs.existsSync(portFile(dir)), 'frei: Standard 8787, nichts gemerkt');
    r = await choosePort({kind: 'ride', dataDir: dir, check: fake({busy: [8787]})});
    check(r.port === 8789 && r.moved && r.from === 8787 && readSavedPort(dir, 'ride') === 8789, '8787 von fremdem Programm belegt: 8789, gemerkt');
    r = await choosePort({kind: 'ride', dataDir: dir, check: fake({})});
    check(r.port === 8789 && !r.moved, 'nächster Start: bleibt bei 8789, auch wenn 8787 wieder frei ist (Lesezeichen, Kopplung)');
    r = await choosePort({kind: 'ride', dataDir: dir, check: fake({busy: [8789]})});
    check(r.port === 8787 && r.moved && readSavedPort(dir, 'ride') == null, 'gemerkter belegt, Standard frei: zurück zu 8787, Merker weg');
    r = await choosePort({kind: 'ride', dataDir: dir, check: fake({busy: [8787, 8789, 8790]})});
    check(r.port === 8791, 'mehrere belegt: nächster freier (8791)');
    r = await choosePort({kind: 'ride', dataDir: dir, check: fake({busy: [8787], zk: {8791: 'ride'}})});
    check(r.port === 8791 && r.running, 'ZIDEKICK läuft schon auf dem gemerkten Port: running');
    const d2 = path.join(tmp, 'b');
    r = await choosePort({kind: 'run', dataDir: d2, check: fake({busy: [8788], zk: {8789: 'ride'}})});
    check(r.port === 8790 && !r.running, 'Laufen, 8788 belegt, Rad-ZIDEKICK auf 8789: nimmt 8790 statt des Rad-Navis');
    r = await choosePort({kind: 'run', dataDir: path.join(tmp, 'c'), check: fake({busy: [8788]})});
    check(r.port === 8789, 'Laufen weicht nie auf 8787 aus');
    r = await choosePort({kind: 'ride', dataDir: path.join(tmp, 'd'), save: false, check: fake({busy: [8787]})});
    check(r.port === 8789 && !fs.existsSync(portFile(path.join(tmp, 'd'))), 'save: false (Demo) merkt nichts');
    const allBusy = Array.from({length: 40}, (_, i) => 8787 + i);
    r = await choosePort({kind: 'ride', dataDir: path.join(tmp, 'e'), check: fake({busy: allBusy})});
    check(r.port === 8787 && r.busy, 'nichts frei: Standard, busy (Start meldet den Fehler)');

    // Echte Prüfungen gegen kleine Testserver
    await listen(BASE, json({ok: true}));                          // fremdes Programm, das auf alles {"ok":true} sagt
    await listen(BASE + 1, json({ok: true, app: 'zidekick', kind: 'ride'}));
    await listen(BASE + 2, (q, s) => { s.writeHead(404); s.end(); });
    check(!(await portFree(BASE)) && !(await isZidekick(BASE)), 'fremder Server: belegt, kein ZIDEKICK');
    check(await isZidekick(BASE + 1) && await isZidekick(BASE + 1, 'ride') && !(await isZidekick(BASE + 1, 'run')), 'ZIDEKICK erkannt, nach Sportart getrennt');
    check(!(await isZidekick(BASE + 2)) && !(await portFree(BASE + 2)), '404-Server: belegt, kein ZIDEKICK');
    check(await portFree(BASE + 3), 'unbenutzter Port: frei');

    // Steuerung: Port anzeigen und festlegen (Server mit --port: der gilt, gemerkt wird für den Start ohne)
    const daten = path.join(tmp, 'srv'), leer = path.join(tmp, 'leer');
    fs.mkdirSync(leer, {recursive: true});
    const P = BASE + 5;
    srv = spawn(process.execPath, ['src/server.mjs', '--daten', daten, '--zwift-daten', leer, '--zwift-install', leer, '--port', String(P), '--https-port', String(P + 1),
        '--ohne-fenster', '--ohne-landkarte', '--nur-lesen'], {cwd: ROOT});
    srv.stdout.on('data', () => {}); srv.stderr.on('data', () => {});
    const url = p => `http://127.0.0.1:${P}${p}`;
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { await new Promise(r => setTimeout(r, 250)); up = await isZidekick(P, 'ride'); }
    if (!up) throw new Error('Server startet nicht');
    const post = async body => { const x = await fetch(url('/api/port'), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}); return {status: x.status, j: await x.json()}; };
    let j = await (await fetch(url('/api/port'))).json();
    check(j.port === P && j.default === 8787 && j.explicit === true && j.next === P, 'GET /api/port: aktueller Port, Standard, mit --port gestartet');
    let x = await post({port: 9001});
    check(x.status === 200 && readSavedPort(daten, 'ride') === 9001, 'POST 9001: für den nächsten Start gemerkt');
    x = await post({port: 80});
    check(x.status === 400 && readSavedPort(daten, 'ride') === 9001, 'POST 80: abgelehnt (zu klein)');
    x = await post({port: 'abc'});
    check(x.status === 400, 'POST abc: abgelehnt');
    x = await post({port: 8788});
    check(x.status === 400 && /Lauf/.test(x.j.error), 'POST 8788: für Laufen reserviert');
    x = await post({port: null});
    check(x.status === 200 && readSavedPort(daten, 'ride') == null, 'POST null: wieder Standard');
    x = await post({port: 8787});
    check(x.status === 200 && readSavedPort(daten, 'ride') == null, 'POST 8787 (Standard): kein Merker');
    const page = await (await fetch(url('/steuerung'))).text();
    check(page.includes('id="portBox"') && page.includes('id="portIn"'), 'Steuerung hat den Port-Bereich');
} catch (e) {
    abort(e);
} finally {
    srv?.kill();
    for (const s of servers) s.close();
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmp, {recursive: true, force: true}); } catch { /* Windows hält evtl. noch fest */ }
}
report();
