// Gemeinsamer Starter für die Nachspiel-Tests: Server im Nachspielmodus mit eigenem Datenordner
// (eigene Routen aus test/daten), kein Zwift-Log, keine Abfragen, kein Tastendruck.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWN = path.join(ROOT, 'test', 'daten', 'eigene-routen.json');
const ownList = JSON.parse(fs.readFileSync(OWN, 'utf8'));
export const ownId = ownList[0].id;
export const ownIdOf = name => ownList.find(r => r.name === name)?.id;
export const readRows = file => fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));

export async function startReplay(fixture, port, extra = [], env = process.env) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-test-'));
    fs.copyFileSync(OWN, path.join(dataDir, 'eigene-routen.json'));
    const srv = spawn(process.execPath, ['src/server.mjs', '--nachspielen', fixture, '--daten', dataDir, '--port', String(port), '--https-port', String(port + 1), '--ohne-fenster', ...extra],
        {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '';
    srv.stdout.on('data', d => { out += d; });
    srv.stderr.on('data', d => { out += d; });
    const base = `http://localhost:${port}`;
    const call = async (p, body, method = 'POST') => (await fetch(base + p, {method, headers: {'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body)})).json();
    const stop = () => { srv.kill(); fs.rmSync(dataDir, {recursive: true, force: true}); };
    for (let i = 0; ; i++) {
        try { await fetch(base + '/api/status'); break; } catch {
            if (i > 150) { stop(); throw new Error('Server startet nicht:\n' + out); }
            await new Promise(r => setTimeout(r, 200));
        }
    }
    // Mitschrift der Automatik in diesem Testlauf (Begründungen, Tastendrücke)
    const autoLog = () => { try { return fs.readFileSync(path.join(dataDir, 'automatik.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
    return {call, stop, autoLog, dataDir, step: n => call('/api/nachspielen', {n})};
}

// Prüfungen sammeln und am Ende melden
export function checker(title) {
    const fails = [];
    let count = 0;
    return {
        check(ok, what, detail = '') { count++; if (!ok) fails.push(`${what}${detail ? ` (${detail})` : ''}`); },
        abort(e) { fails.push('Abbruch: ' + e.message); },
        report() {
            if (fails.length) {
                console.log(`${title}: ${fails.length} von ${count} Prüfungen fehlgeschlagen:`);
                for (const f of fails) console.log('  ✗ ' + f);
                process.exit(1);
            }
            console.log(`${title}: alle ${count} Prüfungen bestanden.`);
        },
    };
}
