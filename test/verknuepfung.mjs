// Prüft die Verknüpfungen mit ZIDEKICK-Icon, die das Paket beim Start neben die .cmd-Dateien legt
// (auch bei Leerzeichen und Apostroph im Ordnernamen und nach dem Verschieben). Nur Windows, nur
// Testordner. Aufruf: node test/verknuepfung.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ROOT, checker} from './replay.mjs';
import {makeShortcuts, SHORTCUTS} from '../src/background.mjs';

const {check, abort, report} = checker('Verknüpfungen');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-lnk-'));
// Ziel und Symbol einer Verknüpfung, über Windows selbst gelesen
const read = lnk => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$l=(New-Object -ComObject WScript.Shell).CreateShortcut($env:ZK_LNK);@{t=$l.TargetPath;i=$l.IconLocation;w=$l.WorkingDirectory}|ConvertTo-Json`],
    {encoding: 'utf8', env: {...process.env, ZK_LNK: lnk}, windowsHide: true}));
try {
    if (process.platform !== 'win32') console.log('  (nicht Windows: übersprungen)');
    else {
        check(makeShortcuts(ROOT) === null && !fs.existsSync(path.join(ROOT, 'ZIDEKICK.lnk')), 'Entwicklungsordner: keine Verknüpfungen');
        const pack = dir => {
            for (const [, cmd] of SHORTCUTS) { fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(path.join(dir, cmd), '@echo off\r\n'); }
            fs.mkdirSync(path.join(dir, 'public'), {recursive: true}); fs.mkdirSync(path.join(dir, 'node'));
            fs.writeFileSync(path.join(dir, 'node', 'node.exe'), '');
            fs.copyFileSync(path.join(ROOT, 'public', 'zidekick.ico'), path.join(dir, 'public', 'zidekick.ico'));
            return dir;
        };
        const a = pack(path.join(tmp, "Tobi's ZIDEKICK 0.7.2"));
        check(await makeShortcuts(a), 'angelegt');
        for (const [name, cmd] of SHORTCUTS) {
            const l = read(path.join(a, name + '.lnk'));
            check(l.t === path.join(a, cmd) && l.w === a && l.i === path.join(a, 'public', 'zidekick.ico') + ',0', `${name}: Ziel, Ordner und Icon`, JSON.stringify(l));
        }
        const b = path.join(tmp, 'verschoben');
        fs.renameSync(a, b);
        check(await makeShortcuts(b) && read(path.join(b, 'ZIDEKICK.lnk')).t === path.join(b, 'ZIDEKICK starten.cmd'), 'nach dem Verschieben neu ausgerichtet');
    }
} catch (e) { abort(e); }
finally { fs.rmSync(tmp, {recursive: true, force: true}); }
report();
