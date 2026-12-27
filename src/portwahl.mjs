// Port wählen: 8787 (Laufen 8788), außer ein anderes Programm hat ihn schon.
//
// Belegt ein anderes Programm den Port (bei einem Tester etwa der Server eines anderen Radsport-Programms),
// nimmt ZIDEKICK den nächsten freien und merkt ihn sich in port.json im Datenordner. So bleibt die
// Adresse bei jedem Start gleich: Lesezeichen und gekoppelte Geräte auf Handy und Tablet hängen an ihr.
// In der Steuerung lässt sich der Port auch selbst festlegen (gilt ab dem nächsten Start).
// Läuft ZIDEKICK schon auf dem Port, bleibt es bei ihm (der Start öffnet dann nur dessen Steuerung).
// Mit --port (oder PORT) angegeben: genau dieser Port, nichts wird gesucht oder gemerkt.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const DEFAULT_PORTS = {ride: 8787, run: 8788};
export const PORT_MIN = 1024, PORT_MAX = 65000; // HTTPS liegt 656 darüber, die Prüfung noch 100 mehr
const TRIES = 30;

export const portFile = dataDir => path.join(dataDir, 'port.json');
export const validPort = p => Number.isInteger(p) && p >= PORT_MIN && p <= PORT_MAX;

export function readSavedPort(dataDir, kind) {
    try { const p = JSON.parse(fs.readFileSync(portFile(dataDir), 'utf8'))[kind]; return validPort(p) ? p : null; }
    catch { return null; }
}
// port null: wieder den Standard nehmen
export function savePort(dataDir, kind, port) {
    let all = {};
    try { all = JSON.parse(fs.readFileSync(portFile(dataDir), 'utf8')) || {}; } catch { /* noch keine */ }
    if (port == null) delete all[kind]; else all[kind] = port;
    fs.mkdirSync(dataDir, {recursive: true});
    fs.writeFileSync(portFile(dataDir), JSON.stringify(all, null, 2));
}

// Antwortet dort ZIDEKICK? (/api/ping liefert {"ok":true,"app":"zidekick","kind":"ride"}; ältere Versionen
// nur {"ok":true}, darum zusätzlich /api/status mit seinen typischen Feldern). Mit kind: nur ein ZIDEKICK
// derselben Sportart zählt, das andere belegt den Port nur (Rad und Laufen laufen getrennt).
export async function isZidekick(port, kind = null, host = '127.0.0.1') {
    const get = async p => {
        try {
            const r = await fetch(`http://${host}:${port}${p}`, {signal: AbortSignal.timeout(1500)});
            return r.ok ? await r.json() : null;
        } catch { return null; }
    };
    const ping = await get('/api/ping');
    if (ping?.app === 'zidekick') return !kind || !ping.kind || ping.kind === kind;
    if (ping?.ok !== true) return false;
    const s = await get('/api/status');
    return !!s && typeof s === 'object' && 'port' in s && 'lan' in s && 'readOnly' in s && (!kind || !s.port || s.port === DEFAULT_PORTS[kind]);
}

// Frei heißt: Binden klappt und niemand nimmt auf 127.0.0.1 Verbindungen an. Das Zweite zählt auf dem
// Mac: Dort lässt sich 0.0.0.0 binden, auch wenn ein anderes Programm nur 127.0.0.1 belegt.
function canBind(port) {
    return new Promise(done => {
        const s = net.createServer();
        s.once('error', () => done(false));
        s.listen(port, '0.0.0.0', () => s.close(() => done(true)));
    });
}
function answers(port) {
    return new Promise(done => {
        const c = net.connect({port, host: '127.0.0.1'});
        const end = v => { c.destroy(); done(v); };
        c.setTimeout(800, () => end(false));
        c.once('connect', () => end(true));
        c.once('error', () => end(false));
    });
}
export const portFree = async port => !(await answers(port)) && await canBind(port);

// Liefert {port, explicit, running, moved, from}: running = dort läuft schon ZIDEKICK;
// moved = anderer Port als gemerkt/Standard, weil jener belegt war (from).
export async function choosePort({explicit, kind, dataDir, save = true, check = {isZidekick, portFree}}) {
    if (explicit != null) return {port: explicit, explicit: true, running: false, moved: false};
    const def = DEFAULT_PORTS[kind] ?? DEFAULT_PORTS.ride;
    const first = readSavedPort(dataDir, kind) ?? def;
    if (await check.isZidekick(first, kind)) return {port: first, explicit: false, running: true, moved: false};
    if (await check.portFree(first)) return {port: first, explicit: false, running: false, moved: false};
    // Belegt von einem anderen Programm: Standard, dann ab 8789 aufwärts (die Standards beider Sportarten
    // ausgelassen, damit Rad und Laufen sich nicht in die Quere kommen)
    const others = new Set(Object.values(DEFAULT_PORTS).filter(p => p !== def));
    const tries = [def];
    for (let p = Math.max(...Object.values(DEFAULT_PORTS)) + 1; tries.length < TRIES; p++) if (!others.has(p)) tries.push(p);
    for (const p of tries) {
        if (p === first) continue;
        if (await check.isZidekick(p, kind)) return {port: p, explicit: false, running: true, moved: true, from: first};
        if (!(await check.portFree(p))) continue;
        if (save) try { savePort(dataDir, kind, p === def ? null : p); } catch (e) { console.warn('Port nicht gemerkt:', e.message); }
        return {port: p, explicit: false, running: false, moved: true, from: first};
    }
    return {port: first, explicit: false, running: false, moved: false, busy: true}; // nichts frei: Fehler beim Start
}
