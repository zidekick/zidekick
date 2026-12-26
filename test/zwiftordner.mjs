// Prüft, wie ZIDEKICK Zwifts Ordner findet und wie man ihn in der Steuerung angibt: Erkennen von Daten-
// und Programmordner (auch Log.txt, Logs, ZwiftLauncher.exe, Ordner darüber, macOS-App), Vorrang von
// Startoption und gespeichertem Ordner, und ein Server ohne Zwift, dem man den Ordner nachreicht.
// Nur Testordner; Zwifts echte Daten werden höchstens gelesen. Aufruf: node test/zwiftordner.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {ROOT, checker} from './replay.mjs';
import {checkFolder, findDataDir, findInstallDir, installRoot, isDataDir} from '../src/zwiftpaths.mjs';

const {check, abort, report} = checker('Zwift-Ordner');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-ordner-'));
const mk = (...p) => { const d = path.join(tmp, ...p); fs.mkdirSync(d, {recursive: true}); return d; };
const touch = (...p) => { mk(...p.slice(0, -1)); fs.writeFileSync(path.join(tmp, ...p), ''); return path.join(tmp, ...p); };

// Testordner: Daten nur mit Log, Daten mit Log und Routen, Programm unter „Spiele“, macOS-App, leer
const logOnly = path.join(tmp, 'nurlog'); touch('nurlog', 'Logs', 'Log.txt');
const full = path.join(tmp, 'daten'); touch('daten', 'Logs', 'Log.txt'); touch('daten', 'dlc', 'routen.zip');
mk('Spiele', 'Zwift', 'assets', 'Worlds'); const launcher = touch('Spiele', 'Zwift', 'ZwiftLauncher.exe');
mk('Programme', 'Zwift.app', 'Contents', 'Resources', 'assets', 'Worlds');
const empty = mk('leer');

let srv;
try {
    // Ordner erkennen
    check(checkFolder('relativ/pfad').error === 'relativ', 'relativer Pfad abgelehnt');
    check(checkFolder(path.join(tmp, 'gibtsnicht')).error === 'fehlt', 'fehlender Ordner gemeldet');
    check(!checkFolder(empty).data && !checkFolder(empty).install, 'leerer Ordner: nichts gefunden');
    check(checkFolder(path.join(full, 'Logs', 'Log.txt')).data === full, 'Datei Log.txt → Datenordner', JSON.stringify(checkFolder(path.join(full, 'Logs', 'Log.txt'))));
    check(checkFolder(path.join(full, 'Logs')).data === full, 'Ordner Logs → Datenordner');
    check(checkFolder(`"${full}${path.sep}"`).data === full, 'Anführungszeichen und Schrägstrich am Ende');
    check(checkFolder(path.join(tmp, 'Spiele')).install === path.join(tmp, 'Spiele', 'Zwift'), 'Ordner darüber → Programmordner');
    check(checkFolder(launcher).install === path.join(tmp, 'Spiele', 'Zwift'), 'ZwiftLauncher.exe → Programmordner');
    check(checkFolder(path.join(tmp, 'Spiele', 'Zwift', 'assets', 'Worlds')).install === path.join(tmp, 'Spiele', 'Zwift'), 'assets/Worlds → Programmordner');
    check(installRoot(path.join(tmp, 'Programme', 'Zwift.app')) === path.join(tmp, 'Programme', 'Zwift.app', 'Contents', 'Resources'), 'macOS-App: assets im Paket');
    check(isDataDir(logOnly) && isDataDir(full) && !isDataDir(empty), 'Datenordner an Log oder Routen erkannt');

    // Vorrang: Startoption > gespeichert > Suche; ungültig Gespeichertes wird übergangen
    check(findDataDir({candidates: [logOnly, full]}).dir === full, 'Suche: Ordner mit Routen und Log zuerst');
    check(findDataDir({saved: logOnly, candidates: [full]}).dir === logOnly, 'gespeicherter Ordner vor der Suche');
    check(findDataDir({saved: empty, candidates: [full]}).dir === full, 'unbrauchbarer gespeicherter Ordner → Suche');
    check(findDataDir({arg: empty, candidates: [full]}).dir === null, 'Startoption ohne Daten: nicht weitersuchen');
    check(findDataDir({candidates: [empty]}).dir === null, 'nichts gefunden');
    check(findInstallDir({saved: path.join(tmp, 'Spiele', 'Zwift'), candidates: []}).source === 'gespeichert', 'Programm: gespeicherter Ordner');
    check(findInstallDir({candidates: [empty, path.join(tmp, 'Spiele', 'Zwift')]}).dir === path.join(tmp, 'Spiele', 'Zwift'), 'Programm: Suche der Reihe nach');
    check(findInstallDir({arg: empty}).dir === null, 'Programm: Startoption ohne assets → nicht gefunden');

    // Server ohne Zwift: startet, meldet es und nimmt den Ordner aus der Steuerung
    const port = 8793, base = `http://localhost:${port}`, daten = mk('zidekick-daten');
    srv = spawn(process.execPath, ['src/server.mjs', '--daten', daten, '--zwift-daten', empty, '--zwift-install', empty, '--port', String(port),
        '--https-port', String(port + 1), '--ohne-fenster', '--nur-lesen', '--ohne-landkarte'], {cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
            env: {...process.env, ...(process.platform === 'darwin' ? {HOME: tmp} : {})}});
    let out = '';
    srv.stdout.on('data', d => { out += d; }); srv.stderr.on('data', d => { out += d; });
    for (let i = 0; ; i++) {
        try { await fetch(base + '/api/status'); break; } catch {
            if (i > 150) throw new Error('Server startet nicht:\n' + out);
            await new Promise(r => setTimeout(r, 200));
        }
    }
    const post = async dir => { const r = await fetch(base + '/api/zwift-ordner', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({dir})}); return {status: r.status, j: await r.json()}; };
    const st = await (await fetch(base + '/api/status')).json();
    check(st.zwift && !st.zwift.data && !st.zwift.install, 'Server ohne Zwift gestartet und meldet es', JSON.stringify(st.zwift));
    check(/Zwift-Daten nicht gefunden/.test(out), 'Hinweis im Protokoll');
    const info = await (await fetch(base + '/api/zwift-ordner')).json();
    check(info.routes === 0 && info.dataSource === 'start', 'Ordnerangaben abrufbar', JSON.stringify(info));

    let r = await post('relativ');
    check(r.status === 400 && /vollständigen Pfad/.test(r.j.error), 'relativer Pfad: Fehlermeldung', JSON.stringify(r.j));
    r = await post(empty);
    check(r.status === 400 && /weder/.test(r.j.error), 'leerer Ordner: Fehlermeldung', r.j.error);
    r = await post(path.join(tmp, 'Spiele'));
    check(r.status === 200 && r.j.found.install && !r.j.found.data && r.j.install === path.join(tmp, 'Spiele', 'Zwift'), 'Programmordner angegeben', JSON.stringify(r.j));
    const saved = JSON.parse(fs.readFileSync(path.join(daten, 'einstellungen.json'), 'utf8'));
    check(saved.zwiftInstall === path.join(tmp, 'Spiele', 'Zwift') && saved.zwiftData == null, 'Programmordner gespeichert', JSON.stringify(saved));

    // Mit echten Zwift-Daten (nur gelesen), falls auf diesem Rechner vorhanden
    const real = findDataDir();
    if (real.dir) {
        // Unter macOS liegen die Routen im Programmordner. Deshalb zuerst die echte Installation auswählen.
        if (process.platform === 'darwin' && findInstallDir().dir) await post(findInstallDir().dir);
        r = await post(path.join(real.dir, 'Logs', 'Log.txt'));
        check(r.status === 200 && r.j.found.data && r.j.routes > 100, 'Datenordner über Log.txt angegeben: Routen geladen', JSON.stringify({...r.j, data: undefined}));
        const st2 = await (await fetch(base + '/api/status')).json();
        check(st2.zwift.data && st2.zwift.install, 'danach alles gefunden', JSON.stringify(st2.zwift));
        const worlds = await (await fetch(base + '/api/plan/worlds')).json();
        check((worlds.worlds || []).length > 3, 'Routen ohne Neustart nutzbar', JSON.stringify(worlds).slice(0, 80));
    } else console.log('  (keine Zwift-Daten auf diesem Rechner: Teil mit echten Routen übersprungen)');

    // Landkarte: Routendaten aus dem angegebenen Ordner, auch wenn am üblichen Ort keine liegen
    const prog = findInstallDir();
    if (real.dir && prog.dir) {
        const land = (extra, aus) => spawnSync(process.execPath, ['src/landbuild.mjs', '1', '--zwift', prog.dir, '--out', path.join(tmp, aus), ...extra],
            {cwd: ROOT, encoding: 'utf8', env: {...process.env, LOCALAPPDATA: empty}});
        const l = land(['--zwift-daten', real.dir], 'land');
        check(l.status === 0 && fs.existsSync(path.join(tmp, 'land', 'world1-land.gz')), 'Landkarte mit Datenordner an anderem Ort', (l.stdout + l.stderr).slice(-300));
        const o = land(['--zwift-daten', empty], 'land-ohne');
        if (process.platform === 'darwin') {
            check(o.status === 0 && fs.existsSync(path.join(tmp, 'land-ohne', 'world1-land.gz')), 'Landkarte aus Mac-Programmarchiv ohne DLC', (o.stdout + o.stderr).slice(-300));
        } else {
            check(o.status !== 0 && !fs.existsSync(path.join(tmp, 'land-ohne', 'world1.json')), 'Landkarte ohne Routendaten: nichts vermerkt, nächster Start versucht es neu', (o.stdout + o.stderr).slice(-300));
        }
    } else console.log('  (Zwift nicht vollständig auf diesem Rechner: Landkarte übersprungen)');
} catch (e) { abort(e); }
finally { srv?.kill(); try { fs.rmSync(tmp, {recursive: true, force: true}); } catch {} }
report();
