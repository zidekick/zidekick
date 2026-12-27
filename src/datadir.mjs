// Wo liegen die eigenen Daten (Anmeldung, eigene Routen, Einstellungen, Gelerntes, Mitschriften)?
// Früher in data/ im Programmordner: Jede neue Version liegt in einem neuen Ordner und begann leer.
// Jetzt an einem festen Ort je Benutzer, den jede Version wiederfindet:
//   Windows  %LOCALAPPDATA%\ZIDEKICK
//   macOS    ~/Library/Application Support/ZIDEKICK
//   Linux    $XDG_DATA_HOME/ZIDEKICK, sonst ~/.local/share/ZIDEKICK
// Bewusst nicht unter „Dokumente“: Den Ordner gleicht OneDrive oder iCloud oft ab, dann läge die
// Zwift-Anmeldung in der Cloud. Im Git-Checkout (Entwicklung) bleibt es bei data/ neben dem Programm.
// Ist der feste Ordner noch leer, werden die Daten einer älteren Version einmal kopiert (nie verschoben).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

export function userDataDir(platform = process.platform, env = process.env, home = os.homedir()) {
    const p = platform === 'win32' ? path.win32 : path.posix;
    if (platform === 'win32') return p.join(env.LOCALAPPDATA || p.join(home, 'AppData', 'Local'), 'ZIDEKICK');
    if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'ZIDEKICK');
    return p.join(env.XDG_DATA_HOME || p.join(home, '.local', 'share'), 'ZIDEKICK');
}

// Standardordner dieses Programms. Lässt sich der feste Ort nicht beschreiben, gilt wie früher data/.
export function defaultDataDir(root = ROOT, user = userDataDir()) {
    const beside = path.join(root, 'data');
    if (exists(path.join(root, '.git'))) return beside;
    try {
        fs.mkdirSync(user, {recursive: true, mode: 0o700}); // auf gemeinsam genutzten Rechnern nur für den Benutzer
        fs.accessSync(user, fs.constants.W_OK);
        return user;
    } catch { return beside; }
}
let cached;
// Auch die früh geladenen Karten- und Straßencaches sollen dem Mac-Startordner folgen.
export function standardDataDir() {
    const i = process.platform === 'darwin' ? process.argv.indexOf('--daten') : -1;
    if (i > 0 && process.argv[i + 1]) return path.resolve(process.argv[i + 1]);
    return cached ??= defaultDataDir();
}

// Daran erkennt man einen benutzten Datenordner (Protokolle und Zwischenspeicher zählen nicht)
const PERSONAL = ['eigene-routen.json', 'token.json', 'einstellungen.json', 'wertungen.json', 'startpunkte.json', 'steer.json', 'fahrt.jsonl', 'lauf.jsonl'];
// Nur den eigenen macOS-Ordner und bekannte Dateien absichern, nie fremde --daten-Pfade.
// Am geöffneten Objekt prüfen und ändern. Keine Links verfolgen, keine rekursive Rechteänderung.
export function prepareMacData(dir) {
    if (path.resolve(dir) !== userDataDir('darwin')) return;
    const {O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK} = fs.constants;
    function protect(file, directory) {
        const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | (directory ? O_DIRECTORY : 0));
        try {
            const st = fs.fstatSync(fd);
            if (st.uid !== process.getuid() || !(directory ? st.isDirectory() : st.isFile() && st.nlink === 1))
                throw new Error('Unsicherer ZIDEKICK-Datenordner');
            const mode = directory ? 0o700 : 0o600;
            if ((st.mode & 0o7777) !== mode) fs.fchmodSync(fd, mode);
        } finally { fs.closeSync(fd); }
    }
    fs.mkdirSync(dir, {recursive: true, mode: 0o700});
    protect(dir, true);
    const files = new Set([...PERSONAL, MARK, 'https.json', 'kopplung.json', 'launcher.log',
        'eigene-routen-demo.json', 'zwift-routenauswahl.json']);
    for (const name of fs.readdirSync(dir)) {
        const folder = ['land', 'roads', 'fahrten'].includes(name);
        if (folder || files.has(name) || /^(?:automatik|protokoll(?:-\d+)?)(?:\.alt)?\.log$/.test(name))
            protect(path.join(dir, name), folder);
    }
}

const MARK = 'uebernahme.json'; // woher und wann übernommen: danach nie wieder von selbst
const personal = dir => PERSONAL.filter(f => exists(path.join(dir, f)));
const lastUse = dir => Math.max(0, ...personal(dir).map(f => { try { return fs.statSync(path.join(dir, f)).mtimeMs; } catch { return 0; } }));
const OURS = /^(zidekick|zwift-routen-navi)/i;
const subdirs = dir => { try { return fs.readdirSync(dir, {withFileTypes: true}).filter(e => e.isDirectory() && OURS.test(e.name)).map(e => path.join(dir, e.name)); } catch { return []; } };
const newest = dirs => [...new Set(dirs)].filter(d => personal(d).length).sort((a, b) => lastUse(b) - lastUse(a))[0] || null;

// Datenordner älterer Versionen in der Nähe: im eigenen Programmordner (neue Version darüber entpackt)
// und in Nachbarordnern. Windows entpackt gern doppelt (ZIDEKICK-0.6.1\ZIDEKICK-0.6.1), darum je eine
// Ebene höher und tiefer. Ergebnis: der zuletzt benutzte oder null.
export function findOldData(root = ROOT, target = null) {
    const up = path.dirname(root), progs = [root];
    for (const base of [up, path.dirname(up)]) for (const d of subdirs(base)) progs.push(d, ...subdirs(d));
    return newest(progs.filter(d => exists(path.join(d, 'src', 'server.mjs'))).map(d => path.join(d, 'data'))
        .filter(d => !target || path.resolve(d) !== path.resolve(target)));
}

// Von Hand angegeben: der alte Programmordner, sein data/ oder der Ordner darüber
export function checkOldFolder(input) {
    let d = String(input || '').trim().replace(/^["']+|["']+$/g, '');
    if (d.startsWith('~')) d = path.join(os.homedir(), d.slice(1));
    if (!d || !path.isAbsolute(d)) return {data: null, error: 'relativ'};
    d = path.resolve(d);
    if (!exists(d)) return {data: null, error: 'fehlt', dir: d};
    if (personal(d).length) return {data: d, dir: d};
    return {dir: d, data: newest([d, ...subdirs(d), ...subdirs(d).flatMap(subdirs)].map(x => path.join(x, 'data')))};
}

const skip = name => name === MARK || name === 'kein-zwift' || /\.(lock|neu)$/.test(name) || /^protokoll.*\.log$/.test(name);
function copyMissing(from, to) {
    const copied = [], failed = [];
    const walk = (a, b, rel) => {
        fs.mkdirSync(b, {recursive: true});
        for (const e of fs.readdirSync(a, {withFileTypes: true})) {
            if (skip(e.name)) continue;
            const src = path.join(a, e.name), dst = path.join(b, e.name), name = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) { walk(src, dst, name); continue; }
            if (!e.isFile() || exists(dst)) continue;
            // Erst unter anderem Namen: Bricht das Kopieren ab, bleibt keine halbe Datei liegen
            try { fs.copyFileSync(src, dst + '.neu'); fs.renameSync(dst + '.neu', dst); copied.push(name); }
            catch (err) { try { fs.rmSync(dst + '.neu', {force: true}); } catch { /* egal */ } failed.push(`${name} (${err.message})`); }
        }
    };
    walk(from, to, '');
    return {copied, failed};
}

// Beim Start: Ist der Ordner noch unbenutzt, die Daten einer älteren Version übernehmen.
// Ergebnis {from, copied, failed} oder null (nichts zu tun oder nichts gefunden).
export function adoptOldData(target, root = ROOT) {
    if (exists(path.join(target, MARK)) || personal(target).length) return null;
    const from = findOldData(root, target);
    if (!from) return null;
    const r = copyMissing(from, target);
    mark(target, from);
    return {from, ...r};
}
function mark(target, from) {
    try { fs.writeFileSync(path.join(target, MARK), JSON.stringify({from, at: new Date().toISOString()}, null, 1) + '\n'); } catch { /* nur ein Merker */ }
}
export const adoptedFrom = target => readJSON(path.join(target, MARK));

// Von Hand übernehmen: ergänzt nur. Vorhandene Dateien bleiben; eigene Routen, gelernte Wertungen und
// Startpunkte, die hier fehlen, kommen dazu. Ergebnis {from, routes: neue Routen, copied, failed}.
export function mergeOldData(from, target) {
    let routes = 0;
    const put = (f, v) => { fs.writeFileSync(path.join(target, f + '.neu'), JSON.stringify(v, null, 1)); fs.renameSync(path.join(target, f + '.neu'), path.join(target, f)); };
    const oldRoutes = readJSON(path.join(from, 'eigene-routen.json')), mine = readJSON(path.join(target, 'eigene-routen.json'));
    if (Array.isArray(oldRoutes)) {
        const have = new Set((Array.isArray(mine) ? mine : []).map(r => r.id)), add = oldRoutes.filter(r => r?.id && !have.has(r.id));
        routes = add.length;
        if (Array.isArray(mine) && add.length) put('eigene-routen.json', [...mine, ...add]);
    }
    for (const f of ['wertungen.json', 'startpunkte.json']) {
        const a = readJSON(path.join(from, f)), b = readJSON(path.join(target, f));
        if (a && b) put(f, {...a, ...b});
    }
    const r = copyMissing(from, target);
    mark(target, from);
    return {from, routes, copied: r.copied, failed: r.failed};
}

// Befehl, der den Ordner im Dateimanager zeigt
export const openCommand = (dir, platform = process.platform) =>
    platform === 'win32' ? ['explorer.exe', [dir]] : platform === 'darwin' ? ['open', [dir]] : ['xdg-open', [dir]];
