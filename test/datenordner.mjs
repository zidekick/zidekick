// Prüft den festen Datenordner: Ort je Betriebssystem, Vorrang im Git-Checkout, einmalige Übernahme der
// Daten einer älteren Version beim Start und das Nachreichen von Hand in der Steuerung.
// Nur Testordner mit erfundenen Daten. Aufruf: node test/datenordner.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {ROOT, checker} from './replay.mjs';
import {userDataDir, defaultDataDir, findOldData, adoptOldData, adoptedFrom, checkOldFolder, mergeOldData, openCommand} from '../src/datadir.mjs';

const {check, abort, report} = checker('Datenordner');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-daten-'));
const p = (...a) => path.join(tmp, ...a);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };
const get = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const route = (id, name) => ({id, name, world: 1, sport: 'ride', loop: false, distance: 1000, ascent: 0, waypoints: [{x: 0, z: 0}, {x: 1, z: 1}]});
// Programmordner einer Version, data mit Benutzungszeit (Tage zurück)
function version(dir, data, days) {
    put(path.join(dir, 'src', 'server.mjs'), '');
    for (const [f, v] of Object.entries(data || {})) {
        put(path.join(dir, 'data', f), v);
        const t = new Date(Date.now() - days * 864e5);
        fs.utimesSync(path.join(dir, 'data', f), t, t);
    }
    return dir;
}
let srv;
try {
    // Ort je Betriebssystem
    check(userDataDir('win32', {LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local'}, 'C:\\Users\\a') === 'C:\\Users\\a\\AppData\\Local\\ZIDEKICK', 'Windows: %LOCALAPPDATA%\\ZIDEKICK');
    check(userDataDir('darwin', {}, '/Users/a') === '/Users/a/Library/Application Support/ZIDEKICK', 'macOS: Library/Application Support');
    check(userDataDir('linux', {}, '/home/a') === '/home/a/.local/share/ZIDEKICK', 'Linux: ~/.local/share');
    check(userDataDir('linux', {XDG_DATA_HOME: '/x'}, '/home/a') === '/x/ZIDEKICK', 'Linux: XDG_DATA_HOME');
    check(openCommand('/a b', 'darwin').flat().join('|') === 'open|/a b' && openCommand('C:\\a', 'win32')[0] === 'explorer.exe', 'Ordner öffnen je System');

    // Git-Checkout behält data/, ein entpacktes Paket nimmt den festen Ort
    fs.mkdirSync(p('repo', '.git'), {recursive: true});
    check(defaultDataDir(p('repo'), p('benutzer')) === p('repo', 'data') && !fs.existsSync(p('benutzer')), 'Git-Checkout: data/ neben dem Programm');
    check(defaultDataDir(p('paket'), p('benutzer')) === p('benutzer'), 'Paket: fester Ordner');
    put(p('datei'), 'x');
    check(defaultDataDir(p('paket'), p('datei', 'x')) === p('paket', 'data'), 'fester Ort nicht beschreibbar: wie früher data/');

    // Ältere Versionen daneben, eine davon doppelt entpackt und zuletzt benutzt
    const neu = version(p('dl', 'ZIDEKICK-0.7.0', 'ZIDEKICK-0.7.0'));
    version(p('dl', 'ZIDEKICK-0.5.0'), {'eigene-routen.json': [route('alt', 'Alt')], 'token.json': {refresh_token: 'alt'}}, 30);
    const last = version(p('dl', 'ZIDEKICK-0.6.1', 'ZIDEKICK-0.6.1'), {'eigene-routen.json': [route('r1', 'Eins'), route('r2', 'Zwei')], 'token.json': {refresh_token: 'neu'},
        'einstellungen.json': {lang: 'fr'}, 'wertungen.json': {A: {len: 1}}, 'https.json': {k: 1}, 'fahrt.jsonl': '{}\n', 'roads/world1.json': {}, 'protokoll.log': 'alt', 'land/erzeugen.lock': ''}, 2);
    version(p('dl', 'Anderes-Programm'), {'token.json': {refresh_token: 'fremd'}}, 0);
    version(p('dl', 'ZIDEKICK-0.6.0'), {'protokoll.log': 'nie angemeldet'}, 0);
    check(findOldData(neu) === path.join(last, 'data'), 'zuletzt benutzte Version gefunden, fremde und leere nicht', String(findOldData(neu)));

    const ziel = p('ziel');
    put(path.join(ziel, 'protokoll.log'), 'neu'); // ein Protokoll allein zählt nicht als benutzt
    const a = adoptOldData(ziel, neu);
    check(a?.from === path.join(last, 'data') && !a.failed.length, 'beim ersten Start übernommen', JSON.stringify(a));
    check(get(path.join(ziel, 'eigene-routen.json')).length === 2 && get(path.join(ziel, 'token.json')).refresh_token === 'neu' && get(path.join(ziel, 'einstellungen.json')).lang === 'fr'
        && fs.existsSync(path.join(ziel, 'https.json')) && fs.existsSync(path.join(ziel, 'roads', 'world1.json')), 'Routen, Anmeldung, Einstellungen, Zertifikat, Zwischenspeicher da');
    check(fs.readFileSync(path.join(ziel, 'protokoll.log'), 'utf8') === 'neu' && !fs.existsSync(path.join(ziel, 'land', 'erzeugen.lock')), 'altes Protokoll und Sperrdatei nicht übernommen');
    check(get(path.join(last, 'data', 'eigene-routen.json')).length === 2, 'alter Ordner unverändert');
    check(adoptedFrom(ziel)?.from === path.join(last, 'data'), 'Herkunft gemerkt');

    // Danach nie wieder von selbst, auch nicht nach Abmelden und Löschen
    for (const f of ['eigene-routen.json', 'token.json', 'einstellungen.json', 'wertungen.json', 'fahrt.jsonl']) fs.rmSync(path.join(ziel, f));
    check(adoptOldData(ziel, neu) === null && !fs.existsSync(path.join(ziel, 'token.json')), 'nur einmal: Gelöschtes kommt nicht zurück');
    put(p('benutzt', 'einstellungen.json'), {lang: 'de'});
    check(adoptOldData(p('benutzt'), neu) === null, 'benutzter Ordner wird nicht angefasst');
    // Neue Version über die alte entpackt: data/ im eigenen Programmordner
    const ueber = version(p('einzeln', 'x', 'ZIDEKICK'), {'eigene-routen.json': [route('u', 'Über')]}, 1);
    check(adoptOldData(p('ziel2'), ueber)?.from === path.join(ueber, 'data'), 'data/ im eigenen Programmordner übernommen');
    check(adoptOldData(p('ziel3'), version(p('allein', 'x', 'ZIDEKICK'))) === null, 'keine ältere Version: nichts zu tun');

    // Von Hand: Programmordner, data/ oder der Ordner darüber
    const want = path.join(last, 'data');
    check([last, want, path.dirname(last), p('dl'), `"${last}"`].every(d => checkOldFolder(d).data === want), 'alter Ordner in jeder Form erkannt');
    check(checkOldFolder('abc').error === 'relativ' && checkOldFolder(p('nix')).error === 'fehlt' && !checkOldFolder(p('paket', '..', 'repo')).data, 'ungültige Ordner abgelehnt');
    put(p('ziel4', 'eigene-routen.json'), [route('r1', 'Eins geändert'), route('n', 'Neu')]);
    put(p('ziel4', 'token.json'), {refresh_token: 'hier'}); put(p('ziel4', 'wertungen.json'), {A: {len: 9}, B: {len: 2}});
    const m = mergeOldData(want, p('ziel4')), rs = get(p('ziel4', 'eigene-routen.json'));
    check(m.routes === 1 && rs.map(r => r.name).join() === 'Eins geändert,Neu,Zwei', 'von Hand: fehlende Routen ergänzt, eigene bleiben', JSON.stringify(rs.map(r => r.name)));
    check(get(p('ziel4', 'token.json')).refresh_token === 'hier' && get(p('ziel4', 'wertungen.json')).A.len === 9 && get(p('ziel4', 'einstellungen.json')).lang === 'fr', 'von Hand: Vorhandenes bleibt, Fehlendes kommt dazu');

    // Laufender Server: zeigt den Ort und übernimmt einen alten Ordner ohne Neustart
    const daten = p('server'), leer = p('leer'); fs.mkdirSync(leer);
    put(path.join(daten, 'eigene-routen.json'), [route('n', 'Neu')]);
    srv = spawn(process.execPath, ['src/server.mjs', '--daten', daten, '--zwift-daten', leer, '--zwift-install', leer, '--port', '8799', '--https-port', '8800', '--ohne-fenster', '--ohne-landkarte', '--nur-lesen'], {cwd: ROOT});
    const url = 'http://localhost:8799';
    for (let i = 0; i < 60; i++) { try { if ((await fetch(url + '/api/status')).ok) break; } catch { /* startet noch */ } await new Promise(r => setTimeout(r, 250)); }
    const post = async (u, b) => { const r = await fetch(url + u, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)}); return {status: r.status, ...await r.json()}; };
    const info = await (await fetch(url + '/api/datenordner')).json();
    check(info.dir === daten, 'Steuerung bekommt den Speicherort', JSON.stringify(info));
    const bad = await post('/api/datenordner/uebernehmen', {dir: leer});
    check(bad.status === 400 && !!bad.error, 'Ordner ohne Daten: Fehlermeldung', JSON.stringify(bad));
    // Ohne Anmeldedaten im alten Ordner: Der Test darf Zwifts Server nicht ansprechen
    const ohne = version(p('hand', 'ZIDEKICK-0.6.1'), {'eigene-routen.json': [route('r1', 'Eins')], 'einstellungen.json': {lang: 'fr', sport: 'ride'}}, 1);
    const ok = await post('/api/datenordner/uebernehmen', {dir: ohne});
    const list = (await (await fetch(url + '/api/own')).json()).routes.map(r => r.name);
    check(ok.status === 200 && ok.routes === 1 && list.sort().join() === 'Eins,Neu', 'übernommene Route ist ohne Neustart da', JSON.stringify({ok, list}));
    const st = await (await fetch(url + '/api/status')).json();
    check(st.lang === 'fr', 'Einstellungen gelten sofort', st.lang);
} catch (e) { abort(e); } finally {
    srv?.kill();
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(tmp, {recursive: true, force: true});
}
report();
