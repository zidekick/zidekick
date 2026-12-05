// Wo liegt Zwift auf diesem Rechner? Zwei Ordner, nur lesend genutzt:
//   - Datenordner: Logs/Log.txt (gewählte Route) und dlc/*.zip (Routendaten). Ohne ihn keine Navigation.
//   - Programmordner: assets/Worlds (Straßennetz, Kreuzungen, Landkarte). Ohne ihn fehlen nur diese.
// Reihenfolge: Startoption > in der Steuerung gespeicherter Ordner > übliche Orte des Betriebssystems.
// Unter Windows steht der Installationsort auch in der Liste der installierten Programme (Registry);
// so wird Zwift auch auf einer anderen Partition ohne Rückfrage gefunden. Die macOS-Orte sind
// vermutet (ungetestet); passt keiner, gibt man den Ordner in der Steuerung an.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
export const hasLog = d => exists(path.join(d, 'Logs', 'Log.txt'));
export function hasRoutes(d) {
    try { return fs.readdirSync(path.join(d, 'dlc')).some(f => f.toLowerCase().endsWith('.zip')); } catch { return false; }
}
export const isDataDir = d => !!d && (hasRoutes(d) || hasLog(d));

// Programmordner: assets/Worlds direkt darin oder (macOS-App) in einem Unterordner des Pakets
const INSTALL_SUBS = ['', 'Contents/Resources', 'Contents/MacOS', 'Contents'];
export function installRoot(d) {
    if (!d) return null;
    for (const s of INSTALL_SUBS) if (exists(path.join(d, s, 'assets', 'Worlds'))) return path.join(d, s);
    return null;
}

function reg(args) {
    try { return execFileSync('reg', args, {encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore']}); }
    catch { return ''; }
}
const expandEnv = s => s.replace(/%([^%]+)%/g, (m, k) => process.env[k] ?? m);

// Ordner „Dokumente“ (kann in OneDrive oder auf einer anderen Partition liegen)
function documentsDirs() {
    const home = os.homedir(), out = [];
    if (process.platform === 'win32') {
        const m = reg(['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'])
            .match(/Personal\s+REG_\w+\s+(.+?)\s*$/m);
        if (m) out.push(expandEnv(m[1]));
        for (const od of [process.env.OneDrive, process.env.OneDriveConsumer]) if (od) out.push(path.join(od, 'Documents'), path.join(od, 'Dokumente'));
    }
    out.push(path.join(home, 'Documents'));
    return [...new Set(out)];
}

export function dataCandidates() {
    const home = os.homedir(), c = [];
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) c.push(path.join(process.env.LOCALAPPDATA, 'Zwift'));
    if (process.platform === 'darwin') c.push(path.join(home, 'Library', 'Application Support', 'Zwift'));
    for (const d of documentsDirs()) c.push(path.join(d, 'Zwift'));
    return [...new Set(c)];
}

// Windows: Installationsort aus den Uninstall-Einträgen (Zwifts Installer trägt ihn dort ein)
function registryInstallDirs() {
    if (process.platform !== 'win32') return [];
    const out = [];
    for (const key of ['HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
        'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall']) {
        const found = reg(['query', key, '/s', '/f', 'Zwift', '/d']);
        // Nur Einträge, deren Anzeigename mit „Zwift“ beginnt; Ort aus InstallLocation (sonst App Path, Symbol)
        for (const block of found.split(/\r?\n(?=HKEY_)/)) {
            if (!/DisplayName\s+REG_\w+\s+Zwift\b/i.test(block)) continue;
            const v = name => (block.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+?)\\s*$`, 'mi')) || [])[1];
            const keyName = block.split(/\r?\n/)[0].trim();
            const loc = v('InstallLocation') || v('Inno Setup: App Path')
                || (reg(['query', keyName, '/v', 'InstallLocation']).match(/InstallLocation\s+REG_\w+\s+(.+?)\s*$/m) || [])[1];
            if (loc) out.push(path.resolve(loc.replace(/^"|"$/g, '')));
            const icon = v('DisplayIcon');
            if (icon) out.push(path.dirname(icon.replace(/^"|"$/g, '').replace(/,\d+$/, '')));
        }
    }
    return out;
}

export function installCandidates() {
    const home = os.homedir(), c = [...registryInstallDirs()];
    if (process.platform === 'win32')
        for (const d of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, 'C:/Program Files (x86)']) if (d) c.push(path.join(d, 'Zwift'));
    if (process.platform === 'darwin')
        c.push('/Applications/Zwift.app', path.join(home, 'Applications', 'Zwift.app'), path.join(home, 'Library', 'Application Support', 'Zwift'));
    return [...new Set(c)];
}

// Datenordner: einer mit Routen und Log zuerst, sonst einer mit Routen, sonst einer mit Log.
// arg und saved gehen vor, wenn sie passen. source: 'start' | 'gespeichert' | 'gefunden' | null
export function findDataDir({arg = null, saved = null, candidates = dataCandidates()} = {}) {
    // Startoption: gilt allein; passt sie nicht, wird nicht weitergesucht (die Steuerung fragt dann)
    if (arg) return {dir: isDataDir(path.resolve(arg)) ? path.resolve(arg) : null, source: 'start'};
    if (saved && isDataDir(saved)) return {dir: saved, source: 'gespeichert'};
    const ok = candidates.filter(isDataDir);
    const best = ok.find(d => hasRoutes(d) && hasLog(d)) || ok.find(hasRoutes) || ok[0];
    return best ? {dir: best, source: 'gefunden'} : {dir: null, source: null};
}

export function findInstallDir({arg = null, saved = null, candidates = null} = {}) {
    if (arg) return {dir: installRoot(path.resolve(arg)), source: 'start'};
    if (saved && installRoot(saved)) return {dir: installRoot(saved), source: 'gespeichert'};
    for (const d of candidates || installCandidates()) { const r = installRoot(d); if (r) return {dir: r, source: 'gefunden'}; }
    return {dir: null, source: null};
}

// Vom Nutzer angegebener Ordner: Was davon ist es? Nimmt auch die Datei Log.txt, den Ordner Logs,
// die ZwiftLauncher.exe, den Ordner assets oder den Ordner darüber (z. B. „D:\Spiele“ mit Zwift darin).
export function checkFolder(input) {
    let d = String(input || '').trim().replace(/^["']+|["']+$/g, '');
    if (d.startsWith('~')) d = path.join(os.homedir(), d.slice(1));
    if (!d || !path.isAbsolute(d)) return {data: null, install: null, error: 'relativ'};
    d = path.resolve(d); // ohne Schrägstrich am Ende
    try { if (fs.statSync(d).isFile()) d = path.dirname(d); } catch { /* gibt es nicht: unten */ }
    const base = path.basename(d).toLowerCase();
    if (base === 'logs' || base === 'dlc') d = path.dirname(d);
    else if (base === 'assets') d = path.dirname(d);
    else if (base === 'worlds' && path.basename(path.dirname(d)).toLowerCase() === 'assets') d = path.dirname(path.dirname(d));
    if (!exists(d)) return {data: null, install: null, error: 'fehlt', dir: d};
    const tries = [d, path.join(d, 'Zwift')];
    return {dir: d, data: tries.find(isDataDir) || null, install: tries.map(installRoot).find(Boolean) || null};
}
