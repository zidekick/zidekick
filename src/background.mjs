// Start im Hintergrund und Protokoll.
//
// „ZIDEKICK starten.cmd“ ruft den Server mit --hintergrund auf. Dieser erste Prozess startet den
// eigentlichen Server unsichtbar (ohne Konsolenfenster), wartet, bis er antwortet, öffnet die
// Steuerung im Browser und beendet sich – das schwarze Fenster schließt sich damit von selbst.
// Läuft schon ein Navi auf dem Port, öffnet er nur dessen Steuerung. Klappt der Start nicht,
// bleibt das Fenster mit den letzten Zeilen des Protokolls offen.
//
// Was der Server meldet (console.log/warn/error), landet zusätzlich in einer Protokolldatei unter
// dem Datenordner (siehe datadir.mjs) und in einem Puffer, den die Steuerung am Zwift-PC anzeigt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {isZidekick} from './portwahl.mjs';

export const logFileFor = (dataDir, port) => path.join(dataDir, port === 8787 ? 'protokoll.log' : `protokoll-${port}.log`);

export const openBrowser = url => {
    try {
        if (process.platform === 'win32') spawn('cmd', ['/c', `start "" "${url}"`], {detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true}).unref();
        else if (process.platform === 'darwin') spawn('/usr/bin/open', [url], {detached: true, stdio: 'ignore'}).on('error', () => {}).unref();
    } catch { /* Adresse steht im Fenster */ }
};

// Verknüpfungen „ZIDEKICK“ und „ZIDEKICK Run“ mit ZIDEKICK-Icon im Programmordner des Pakets. Eine .cmd
// kann kein eigenes Symbol tragen, und ins ZIP passen Verknüpfungen nicht (sie brauchen den vollen Pfad).
// Darum bei jedem Start neu geschrieben: So stimmen sie auch, wenn der Ordner verschoben wurde.
// Nur Windows und nur im Paket (erkennbar am mitgelieferten Node; der Git-Checkout hat die .cmd auch).
// Läuft neben dem Serverstart; scheitert es, fehlen nur sie. Liefert ein Promise (true: geschrieben) oder null.
export const SHORTCUTS = [['ZIDEKICK', 'ZIDEKICK starten.cmd'], ['ZIDEKICK Run', 'ZIDEKICK Run starten.cmd']];
export function makeShortcuts(root) {
    if (process.platform !== 'win32' || !fs.existsSync(path.join(root, 'node', 'node.exe')) || !SHORTCUTS.every(([, cmd]) => fs.existsSync(path.join(root, cmd)))) return null;
    // Pfade über Umgebungsvariablen: kein Ärger mit Anführungszeichen im Ordnernamen
    const ps = `$s=New-Object -ComObject WScript.Shell;$r=$env:ZK_ROOT;$i=Join-Path $r 'public\\zidekick.ico';`
        + SHORTCUTS.map(([name, cmd], k) => `$l=$s.CreateShortcut((Join-Path $r '${name}.lnk'));$l.TargetPath=(Join-Path $r '${cmd}');`
            + `$l.WorkingDirectory=$r;$l.IconLocation=$i+',0';$l.Description=$env:ZK_DESC${k};$l.Save();`).join('');
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const env = {...process.env, ZK_ROOT: root, ZK_DESC0: 'ZIDEKICK starten', ZK_DESC1: 'ZIDEKICK Run starten (Laufen)'};
    try {
        const p = spawn(exe, ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', ps], {env, stdio: 'ignore', windowsHide: true});
        return new Promise(r => { p.on('exit', code => r(code === 0)); p.on('error', () => r(false)); });
    } catch { return Promise.resolve(false); } // nur Komfort
}

// Nur ZIDEKICK zählt: Ein anderes Programm auf dem Port darf nicht als „läuft schon“ gelten
const alive = (port, kind) => isZidekick(port, kind);

// Gibt den Exit-Code zurück: 0 = Navi läuft (Fenster darf zugehen), 1 = Fehler (Fenster bleibt offen)
// logPort: nach ihm ist das Protokoll benannt (siehe logFileFor); moved: dieser Port war belegt
export async function launchInBackground({script, args, port, kind = null, logPort = port, root, dataDir, moved = null}) {
    const control = `http://localhost:${port}/steuerung`;
    // Ein eigener Prozess stirbt mit dem Startfenster: darum vor dem Ende abwarten (höchstens 10 s)
    const shortcuts = makeShortcuts(root);
    const done = async code => { if (shortcuts) await Promise.race([shortcuts, new Promise(r => setTimeout(r, 10000))]); return code; };
    const showControl = !args.includes('--ohne-fenster');
    if (await alive(port, kind)) {
        console.log(`ZIDEKICK läuft schon (Port ${port}).${showControl ? ' Die Steuerung öffnet sich im Browser.' : ''}`);
        if (showControl) openBrowser(control);
        return done(0);
    }
    if (moved != null) console.log(`Port ${moved} ist von einem anderen Programm belegt. ZIDEKICK nimmt Port ${port}.`);
    console.log('ZIDEKICK startet … dieses Fenster schließt sich gleich von selbst.');
    const childArgs = [script, ...args.filter(a => a !== '--hintergrund' && a !== '--ohne-fenster'), '--ohne-fenster', '--im-hintergrund'];
    const child = spawn(process.execPath, childArgs, {cwd: root, detached: true, stdio: 'ignore', windowsHide: true});
    let exited = null;
    child.on('exit', code => { exited = code ?? 1; });
    for (let waited = 0; waited < 180000; waited += 500) {
        await new Promise(r => setTimeout(r, 500));
        if (exited != null) break;
        if (await alive(port, kind)) {
            child.unref();
            console.log('ZIDEKICK läuft im Hintergrund. Beenden: in der Steuerung ganz unten „ZIDEKICK BEENDEN“.');
            if (showControl) openBrowser(control);
            return done(0);
        }
    }
    console.log('');
    console.log(exited != null ? 'ZIDEKICK hat sich beim Start beendet.' : 'ZIDEKICK antwortet nicht.');
    try {
        const lines = fs.readFileSync(logFileFor(dataDir, logPort), 'utf8').trimEnd().split(/\r?\n/).slice(-15);
        console.log('Letzte Zeilen aus dem Protokoll:');
        for (const l of lines) console.log('  ' + l);
    } catch { /* kein Protokoll */ }
    if (exited == null) { try { child.kill(); } catch { /* schon weg */ } }
    return done(1);
}

// Auf dem Mac eine Vorgängerdatei behalten, auch bei langen Sitzungen.
// Die fortlaufende Fahrtaufzeichnung des Archivs ist kein Diagnoseprotokoll.
export function appendMacLog(file, line) {
    const limit = 2 * 1024 * 1024;
    if (Buffer.byteLength(line) > limit) return;
    const {O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW, O_NONBLOCK} = fs.constants;
    const open = () => {
        const fd = fs.openSync(file, O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o600);
        try {
            const st = fs.fstatSync(fd);
            if (st.uid !== process.getuid() || !st.isFile() || st.nlink !== 1) throw new Error('Unsichere Protokolldatei');
            if ((st.mode & 0o777) !== 0o600) fs.fchmodSync(fd, 0o600);
            return fd;
        } catch (e) { fs.closeSync(fd); throw e; }
    };
    let fd = open();
    try {
        if (fs.fstatSync(fd).size + Buffer.byteLength(line) > limit) {
            fs.renameSync(file, file.replace(/\.log$/, '.alt.log'));
            fs.closeSync(fd);
            fd = null;
            fd = open();
        }
        fs.writeFileSync(fd, line);
    } finally { if (fd !== null) fs.closeSync(fd); }
}

export function macLogText(text) {
    return text.replace(/^(Route:|Startpunkt gelernt:|Einstieg für|Log: Route gewählt|Gerät gekoppelt:)[\s\S]*/, '$1 …')
        .replaceAll(os.homedir(), '~')
        .replace(/\/Users\/[^/\s]+/g, '~')
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP]');
}

// console.* zusätzlich in Datei und Puffer schreiben. Liefert {lines(since)}.
export function setupLogging(file, keep = 600, silent = false) {
    const buf = [];
    let n = 0, stream = null;
    const mac = process.platform === 'darwin';
    try {
        fs.mkdirSync(path.dirname(file), {recursive: true});
        if (!mac) {
            // Große Datei: einmal zur Seite legen (eine Vorgängerdatei bleibt)
            try { if (fs.statSync(file).size > 2 * 1048576) fs.renameSync(file, file.replace(/\.log$/, '.alt.log')); } catch { /* neu */ }
            stream = fs.createWriteStream(file, {flags: 'a'});
            stream.on('error', () => { stream = null; });
        }
    } catch { stream = null; }
    const pad = v => String(v).padStart(2, '0');
    const stamp = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const fmt = a => a instanceof Error ? (a.stack || a.message) : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })();
    const record = (lvl, list) => {
        const raw = list.map(fmt).join(' '), t = stamp(new Date());
        const text = mac ? macLogText(raw) : raw;
        buf.push({n: ++n, t, lvl, text});
        if (buf.length > keep) buf.shift();
        const line = `${t} ${lvl === 'log' ? '' : lvl.toUpperCase() + ' '}${text}\n`;
        if (mac) {
            try { appendMacLog(file, line); } catch { /* Puffer bleibt verfügbar */ }
        } else if (stream) stream.write(line);
    };
    for (const lvl of ['log', 'warn', 'error']) {
        const orig = console[lvl].bind(console);
        console[lvl] = (...a) => { record(lvl, a); if (!silent) orig(...a); };
    }
    process.on('uncaughtException', e => { record('error', ['Unerwarteter Fehler:', e]); setTimeout(() => process.exit(1), 200); });
    record('log', [mac ? '--- Start' : `--- Start ${process.argv.slice(2).join(' ')}`.trim()]);
    return {lines: since => buf.filter(l => l.n > since), file};
}
