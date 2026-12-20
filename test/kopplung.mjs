// Prüft die Kopplung von Handys (src/pairing.mjs): Code gegen Geräteschlüssel tauschen, Schlüssel
// prüfen, Geräte entfernen, Schutz gegen Durchprobieren. Aufruf: node test/kopplung.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {ROOT, checker} from './replay.mjs';
import {Pairing, deviceName} from '../src/pairing.mjs';

const {check, report} = checker('Kopplung');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-kopplung-'));
let now = Date.parse('2026-12-21T10:00:00Z');
const clock = () => now;
const p = new Pairing(dir, {now: clock});

// Code: sechs Ziffern, bleibt bis zum Ablauf gleich
const c1 = p.code();
check(/^\d{6}$/.test(c1.code), 'Code hat sechs Ziffern', c1.code);
check(p.code().code === c1.code, 'Code bleibt gleich, solange er gilt');
check(c1.expires > now, 'Code hat ein Ablaufdatum');

// Falscher Code: kein Schlüssel
const wrong = String((+c1.code + 1) % 1000000).padStart(6, '0');
const bad = p.pair(wrong, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
check(!bad.key && bad.error, 'Falscher Code wird abgelehnt', JSON.stringify(bad));

// Richtiger Code: Schlüssel, danach neuer Code
const ok = p.pair(c1.code, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
check(typeof ok.key === 'string' && ok.key.length >= 32, 'Richtiger Code gibt Schlüssel', JSON.stringify(ok));
check(p.check(ok.key), 'Schlüssel gilt');
check(!p.check('x'.repeat(43)) && !p.check('') && !p.check(undefined) && !p.check(null), 'Fremde oder leere Schlüssel gelten nicht');
check(p.code().code !== c1.code, 'Nach dem Koppeln gibt es einen neuen Code');
check(p.pair(c1.code, '').error, 'Benutzter Code gilt nicht noch einmal');

// Code mit Leerzeichen (abgetippt) geht auch
const c2 = p.code().code;
const ok2 = p.pair(` ${c2.slice(0, 3)} ${c2.slice(3)} `, 'Mozilla/5.0 (Linux; Android 15; Pixel 9)');
check(!!ok2.key, 'Abgetippter Code mit Leerzeichen');

// Liste: Name, keine Schlüssel
const list = p.list();
check(list.length === 2, 'Zwei Geräte gekoppelt', list.length);
check(list[0].name === 'iPhone' && list[1].name === 'Android', 'Gerätenamen', list.map(d => d.name).join());
check(list.every(d => !('key' in d) && !('hash' in d) && d.id), 'Liste ohne Schlüssel');
const stored = fs.readFileSync(path.join(dir, 'kopplung.json'), 'utf8');
check(!stored.includes(ok.key) && !stored.includes(ok2.key), 'Schlüssel liegen nicht im Klartext in der Datei');

// Gespeichert: nach Neustart weiter gültig
const p2 = new Pairing(dir, {now: clock});
check(p2.check(ok.key) && p2.check(ok2.key), 'Schlüssel gelten nach Neustart');

// Zuletzt gesehen wird aktualisiert
now += 3600000;
p2.check(ok.key);
check(p2.list().find(d => d.name === 'iPhone').lastSeen === now, 'Zuletzt gesehen');

// Code läuft ab
const c3 = p2.code();
now = c3.expires + 1;
check(p2.pair(c3.code, '').error, 'Abgelaufener Code gilt nicht');
check(p2.code().code !== c3.code, 'Nach Ablauf neuer Code');

// Durchprobieren: nach fünf Fehlversuchen neuer Code und kurze Sperre
const c4 = p2.code().code;
const other = String((+c4 + 7) % 1000000).padStart(6, '0');
for (let i = 0; i < 5; i++) p2.pair(other, '');
const locked = p2.pair(c4, '');
check(!locked.key && locked.locked, 'Nach fünf Fehlversuchen gesperrt', JSON.stringify(locked));
check(p2.code().code !== c4, 'Nach fünf Fehlversuchen neuer Code');
now += 61000;
const c5 = p2.code().code;
check(!!p2.pair(c5, '').key, 'Nach der Sperre geht es wieder');

// Entfernen: einzeln und alle
const before = p2.list();
check(p2.remove(before[0].id) === 1, 'Ein Gerät entfernt');
check(!p2.check(ok.key) && p2.check(ok2.key), 'Entferntes Gerät gilt nicht mehr, das andere schon');
check(p2.remove('alle') === 2 && p2.list().length === 0, 'Alle entfernt');
check(!p2.check(ok2.key), 'Nach „alle entfernen“ gilt kein Schlüssel');

// Kaputte Datei: Start ohne Geräte, kein Absturz
fs.writeFileSync(path.join(dir, 'kopplung.json'), '{kaputt');
check(new Pairing(dir, {now: clock}).list().length === 0, 'Kaputte Datei: keine Geräte');

// Gerätenamen aus dem Browserkennung
check(deviceName('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)') === 'iPad', 'Name iPad');
check(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)') === 'Mac', 'Name Mac');
check(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64)') === 'Windows', 'Name Windows');
check(deviceName('') === 'Gerät' || deviceName('') === 'Device', 'Name unbekannt');

fs.rmSync(dir, {recursive: true, force: true});

// --- Über HTTP: Server im Demo-Modus, ein „fremdes“ Gerät per Testschalter ---
const PORT = +(process.env.ZK_TEST_PORT || 8814);
if (await fetch(`http://localhost:${PORT}/api/status`).then(() => true, () => false)) {
    console.error(`Port ${PORT} ist belegt – anderen Server beenden oder ZK_TEST_PORT setzen.`);
    process.exit(1);
}
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-kopplung-http-'));
const srv = spawn(process.execPath, ['src/server.mjs', '--demo', '--daten', dataDir, '--port', String(PORT), '--https-port', String(PORT + 1),
    '--zwift-daten', path.join(dataDir, 'kein-zwift'), '--ohne-fenster'], {cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, ZK_TEST_REMOTE: '1'}});
let out = '';
srv.stdout.on('data', d => { out += d; }); srv.stderr.on('data', d => { out += d; });
const base = `http://localhost:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const call = async (p, {body, method = body ? 'POST' : 'GET', remote = false, key} = {}) => {
    const headers = {'Content-Type': 'application/json'};
    if (remote) headers['x-zk-test-remote'] = '1';
    if (key) headers['x-zidekick-key'] = key;
    const r = await fetch(base + p, {method, headers, body: body ? JSON.stringify(body) : undefined});
    let j = null; try { j = await r.json(); } catch {}
    return {code: r.status, body: j};
};
try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { up = await fetch(base + '/api/status').then(r => r.ok, () => false); if (!up) await sleep(100); }
    if (!up) throw new Error('Server startet nicht: ' + out.slice(-400));

    // Fremdes Gerät ohne Kopplung: ansehen ja, ändern nein
    const st = await call('/api/status', {remote: true});
    check(st.code === 200 && st.body.paired === false && st.body.local === true, 'Status fremd: nicht gekoppelt', JSON.stringify({paired: st.body?.paired}));
    check((await call('/api/own', {remote: true})).code === 200, 'Fremd: eigene Routen ansehen geht');
    const steer = await call('/api/steer', {remote: true, body: {auto: true}});
    check(steer.code === 403 && steer.body.pair === true && steer.body.reason, 'Fremd: Automatik schalten gesperrt', steer.code);
    for (const [p, body, method] of [['/api/steer', {dir: 'down'}], ['/api/select', {hash: null}], ['/api/settings', {theme: 'dark'}],
        ['/api/own', {name: 'x', world: 1, waypoints: []}], ['/api/own/abc', null, 'DELETE'], ['/api/daten/aeltere', {ftp: 1}]]) {
        const r = await call(p, {remote: true, body: body || undefined, method: method || 'POST'});
        check(r.code === 403 && r.body?.pair === true, `Fremd: ${method || 'POST'} ${p} gesperrt`, r.code);
    }
    check((await call('/api/plan/snap', {remote: true, body: {world: 1, x: 0, z: 0}})).code !== 403, 'Fremd: Planer rechnen geht');
    check((await call('/api/kopplung', {remote: true})).code === 403, 'Fremd: Code abfragen gesperrt');
    check((await call('/api/kopplung/entfernen', {remote: true, body: {id: 'alle'}})).code === 403, 'Fremd: Geräte entfernen gesperrt');

    // Am Zwift-PC: ohne Kopplung erlaubt, Code abfragen
    check((await call('/api/status')).body.paired === true, 'Am PC: gilt als gekoppelt');
    const info = await call('/api/kopplung');
    check(info.code === 200 && /^\d{6}$/.test(info.body.code) && Array.isArray(info.body.devices), 'Am PC: Code und Geräteliste', JSON.stringify(info.body));

    // Koppeln mit falschem und richtigem Code
    check((await call('/api/koppeln', {remote: true, body: {code: 'abc'}})).code === 403, 'Koppeln mit falschem Code abgelehnt');
    const pr = await call('/api/koppeln', {remote: true, body: {code: info.body.code}});
    check(pr.code === 200 && typeof pr.body.key === 'string', 'Koppeln mit richtigem Code', JSON.stringify(pr.body));
    const key = pr.body.key;
    check((await call('/api/status', {remote: true, key})).body.paired === true, 'Gekoppelt: Status');
    const s2 = await call('/api/steer', {remote: true, key, body: {auto: false}});
    check(s2.code === 200 && s2.body.ok === true, 'Gekoppelt: Automatik schalten geht', JSON.stringify(s2.body));
    check((await call('/api/settings', {remote: true, key, body: {}})).code === 200, 'Gekoppelt: Einstellungen gehen');
    check((await call('/api/steer', {remote: true, key: key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A'), body: {auto: false}})).code === 403, 'Veränderter Schlüssel gilt nicht');

    // Entfernen am PC: danach wieder gesperrt
    const list = (await call('/api/kopplung')).body.devices;
    check(list.length === 1 && list[0].name, 'Ein Gerät in der Liste', JSON.stringify(list));
    const rm = await call('/api/kopplung/entfernen', {body: {id: 'alle'}});
    check(rm.code === 200 && rm.body.removed === 1 && rm.body.devices.length === 0, 'Am PC: alle entfernt', JSON.stringify(rm.body));
    check((await call('/api/steer', {remote: true, key, body: {auto: false}})).code === 403, 'Nach dem Entfernen gesperrt');
} catch (e) {
    abort(e);
} finally {
    srv.kill();
    await sleep(300);
    fs.rmSync(dataDir, {recursive: true, force: true});
}
report();
