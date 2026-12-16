// Prüft die Ablage der Anmeldung: unter Windows verschlüsselt (DPAPI), sonst nur für den Benutzer lesbar,
// Umstellung alter Klartext-Dateien, Verhalten bei Fehlern, Anmelden und Abmelden.
// Nur erfundene Tokens, Zwift wird nicht angesprochen. Aufruf: node test/anmeldung.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checker} from './replay.mjs';
import {saveToken, loadToken} from '../src/tokenstore.mjs';
import {ZwiftAPI} from '../src/zwiftapi.mjs';

const {check, abort, report} = checker('Anmeldung');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-token-'));
const file = path.join(tmp, 'neu', 'token.json'), raw = () => fs.readFileSync(file, 'utf8');
const win = process.platform === 'win32', SECRET = 'erfunden.Token-äöü_' + 'x'.repeat(1500), later = Date.now() + 864e5;
const broken = {protect() { throw new Error('geht nicht'); }, unprotect() { throw new Error('geht nicht'); }};
const realFetch = globalThis.fetch, warn = console.warn, log = console.log;
const said = [];
try {
    console.warn = console.log = (...a) => said.push(a.join(' '));
    check(loadToken(file) === null, 'ohne Datei: nicht angemeldet');
    check(saveToken(file, {refresh_token: SECRET, refresh_expires_at: later}), 'speichern');
    if (win) check(!raw().includes('erfunden') && JSON.parse(raw()).protected === 'dpapi', 'Windows: kein Klartext in der Datei');
    else check((fs.statSync(file).mode & 0o777) === 0o600, 'nur für den eigenen Benutzer lesbar');
    const t = loadToken(file);
    check(t?.refresh_token === SECRET && t.refresh_expires_at === later, 'wieder gelesen');
    check(!fs.existsSync(file + '.neu'), 'keine Zwischendatei übrig');

    // Datei von 0.7.1 oder älter: gilt weiter und wird umgestellt
    const old = JSON.stringify({refresh_token: SECRET, refresh_expires_at: later});
    fs.writeFileSync(file, old, {mode: 0o644}); if (!win) fs.chmodSync(file, 0o644);
    check(new ZwiftAPI(file).loggedIn, 'alte Datei: weiter angemeldet');
    check(win ? !raw().includes('erfunden') : (fs.statSync(file).mode & 0o777) === 0o600, 'alte Datei umgestellt');
    check(loadToken(file)?.refresh_token === SECRET, 'umgestellte Datei lesbar');

    // Verschlüsseln klappt nicht: alte Datei bleibt nutzbar, neu wird nie Klartext geschrieben
    fs.writeFileSync(file, old);
    check(loadToken(file, broken)?.refresh_token === SECRET && raw() === old, 'Umstellung gescheitert: nichts verloren');
    fs.rmSync(file);
    check(saveToken(file, {refresh_token: SECRET, refresh_expires_at: later}, broken) === false && !fs.existsSync(file), 'Speichern gescheitert: kein Klartext');
    // Datei von einem anderen PC
    fs.writeFileSync(file, JSON.stringify({protected: 'dpapi', data: Buffer.from('fremd').toString('base64'), refresh_expires_at: later}));
    check(!new ZwiftAPI(file).loggedIn && said.some(s => /nicht lesbar/.test(s)), 'fremde Datei: nicht angemeldet, mit Hinweis');
    fs.writeFileSync(file, JSON.stringify({refresh_token: SECRET, refresh_expires_at: Date.now() - 1}));
    check(loadToken(file) === null, 'abgelaufen: nicht angemeldet');

    // Anmelden, Neustart, Erneuern, Abmelden mit nachgestelltem Zwift
    const asked = [];
    globalThis.fetch = async (url, o) => {
        const token = String(url).includes('/token');
        if (token) asked.push(Object.fromEntries(o.body));
        return new Response(JSON.stringify(token ? {access_token: 'zugang', refresh_token: 'runde' + asked.length, expires_in: 3600, refresh_expires_in: 86400} : {id: 1, firstName: 'A', lastName: 'B'}));
    };
    const a = new ZwiftAPI(file);
    await a.login('niemand', 'geheim');
    check(a.loggedIn && !raw().includes('geheim') && !raw().includes('zugang'), 'angemeldet, Passwort und Zugang nicht gespeichert');
    if (win) check(!raw().includes('runde1'), 'nach dem Anmelden kein Klartext');
    const b = new ZwiftAPI(file);
    await b.getProfile();
    check(asked[1]?.grant_type === 'refresh_token' && asked[1].refresh_token === 'runde1', 'nach Neustart mit dem gespeicherten Token erneuert');
    check(loadToken(file)?.refresh_token === 'runde2', 'erneuertes Token gespeichert');
    b.logout();
    check(!fs.existsSync(file), 'Abmelden löscht die Datei');
    check(!said.some(s => /erfunden|geheim|runde\d/.test(s)), 'nichts Geheimes im Protokoll');
} catch (e) { abort(e); }
finally { globalThis.fetch = realFetch; console.warn = warn; console.log = log; fs.rmSync(tmp, {recursive: true, force: true}); }
report();
