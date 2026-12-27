// ZIDEKICK – Bike Computer for Zwift: kleiner lokaler Server, der die Karte im Heimnetz bereitstellt.
// Liest nur: Zwifts lokale Routendaten, Zwifts Log.txt und die eigene Live-Position über die Zwift-API.
import http from 'node:http';
import https from 'node:https';
import {loadOrCreateCert, certDer, makeProbeCert} from './selfsigned.mjs';
import fs from 'node:fs';
import os from 'node:os';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadRoutes, mapSegments} from './routes.mjs';
import {findDataDir, findInstallDir, checkFolder, hasLog} from './zwiftpaths.mjs';
import {SegmentLearner, sampleFromState} from './learn.mjs';
import {pointAt} from './tracker.mjs';
import {Ride} from './ride.mjs';
import {DataAge} from './dataage.mjs';
import {ZwiftAPI} from './zwiftapi.mjs';
import {ZwiftLog} from './zwiftlog.mjs';
import {buildNetwork} from './network.mjs';
import {worldRoads, setRunning, zwiftInstallDir, zwiftInstallArg, setZwiftInstall} from './worldroads.mjs';
import {decideTurn, decideWay, wayOption, nextKey, simulatedTurns, junctionAt} from './autosteer.mjs';
import {buildTerrain} from './terrain.mjs';
import {buildLayer, resetLand} from './worlds.mjs';
import {LAND_DIR} from './landbuild.mjs';
import {progress} from './progress.mjs';

const terrains = new Map(); // Welt -> Geländeraster
import {findOffers, passesHere, guideFull} from './offers.mjs';
import {Steer} from './steer.mjs';
import {setLang, getLang, tx, word, dict, LANGS} from './i18n.mjs';
import {WORLD_NAMES, snap, planRoute, zwiftStarts, startSuggestions, OwnRoutes, ownToRoute, ownHash, isOwnHash, setLearnedStarts, worldSegments, hasRoad} from './planner.mjs';
import {exportRoute, exportFileName, parseRouteFile, uniqueName, MAX_FILE_BYTES} from './routefile.mjs';
import {routeVersion} from './attempts.mjs';
import {updateArchive, listRecords, readRecord, ownRoutesWithArchive, archiveState, routeVersions, COURSE_TO_WORLD} from './archive.mjs';
import {listActivities, activityTotals, VIDEO_WORLD} from './activities.mjs';
import {LearnedStarts} from './spawns.mjs';
import {forSport, applyRouteMenu, routeMenuFromGameInfo} from './routes.mjs';
import {randomUUID} from 'node:crypto';
import {Pairing} from './pairing.mjs';
import {launchInBackground, setupLogging, logFileFor, appendMacLog, openBrowser as openControl} from './background.mjs';
import {choosePort, validPort, readSavedPort, savePort, DEFAULT_PORTS, PORT_MIN, PORT_MAX} from './portwahl.mjs';
import {standardDataDir, prepareMacData, adoptOldData, adoptedFrom, checkOldFolder, mergeOldData, openCommand} from './datadir.mjs';
import {portalRoute, resetPortal, fixPortalLeadins} from './portal.mjs';
import {portalNetwork, portalTerrain, portalLand, portalMapRot} from './portalmap.mjs';

const networks = new Map(); // Welt und Sportart -> Straßennetz

// Feines Landraster aus Zwifts Übersichtskarten: wird auf diesem Rechner erzeugt (nicht mitgeliefert),
// beim ersten Start und nach Zwift-Updates. Läuft als eigener Prozess, damit die Karte nicht hängt;
// bis es fertig ist, zeigt die Karte das aus den Straßenhöhen berechnete Gelände.
function makeLand() {
    const install = zwiftInstallDir();
    // Die Lage der Karten wird an den Routen gemessen: ohne Routendaten erst, wenn der Ordner angegeben ist
    if (!install || !db.source || args.includes('--ohne-landkarte')) return;
    fs.mkdirSync(LAND_DIR, {recursive: true});
    const lock = path.join(LAND_DIR, 'erzeugen.lock');
    try { if (Date.now() - fs.statSync(lock).mtimeMs > 20 * 60e3) fs.rmSync(lock); } catch {}
    let fd;
    try { fd = fs.openSync(lock, 'wx'); } catch { return; } // läuft schon (z. B. Lauf-Modus daneben)
    fs.closeSync(fd);
    const out = fs.openSync(path.join(LAND_DIR, 'erzeugen.log'), 'w');
    const child = spawn(process.execPath, [path.join(ROOT, 'src', 'landbuild.mjs'), '--zwift', install, ...(MAC ? ['--daten', DATA] : []), ...(zwift.data ? ['--zwift-daten', zwift.data] : [])], {stdio: ['ignore', out, out], windowsHide: true});
    child.on('exit', code => {
        try { fs.rmSync(lock); } catch {}
        fs.closeSync(out);
        if (code !== 0) return console.log(`  Landkarte: Erzeugen fehlgeschlagen (${path.join(LAND_DIR, 'erzeugen.log')})`);
        resetLand(); terrains.clear(); networks.clear();
    });
    child.on('error', () => { try { fs.rmSync(lock); } catch {} });
}

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const argVal = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
// Datenordner (Anmeldung, eigene Routen, Mitschriften …): fester Ort je Benutzer, damit ein Update nichts
// verliert (siehe datadir.mjs); Tests nehmen mit --daten einen eigenen.
const MAC = process.platform === 'darwin';
if (MAC) process.umask(0o077);
const DATA_ARG = argVal('--daten', null);
const DATA = path.resolve(DATA_ARG || standardDataDir());
if (MAC) prepareMacData(DATA);
// Start aus der Mac-App (packaging/macos/launcher.swift): Sie liest auf stdout eine Zeile „ready <port>“ (Server
// läuft) oder „running <port>“ (ZIDEKICK läuft schon dort) und öffnet die Steuerung auf genau diesem Port.
const nativeLauncher = MAC && args.includes('--mac-launcher');
const tellLauncher = (msg, then) => process.stdout.write(msg + '\n', then);
// Nur für Tests: eine Mitschrift (eine JSON-Zeile je Abfrage, {state} oder {logLine}) Schritt für Schritt
// nachspielen, gesteuert über POST /api/nachspielen. Ohne Zwift, ohne Anmeldung, ohne Tastendruck.
const REPLAY_FILE = argVal('--nachspielen', null);
// Start per Doppelklick: unsichtbar im Hintergrund weiterlaufen (siehe background.mjs)
// Port: 8787 (Laufen 8788) oder der gemerkte, ist er von einem anderen Programm belegt, der nächste
// freie (siehe portwahl.mjs). Mit --port genau der angegebene.
const PORT_KIND = args.includes('--laufen') ? 'run' : 'ride';
const PORT_ARG = argVal('--port', process.env.PORT || null);
const portChoice = await choosePort({explicit: PORT_ARG != null && validPort(+PORT_ARG) ? +PORT_ARG : null, kind: PORT_KIND, dataDir: DATA, save: !args.includes('--demo')});
const PORT0 = portChoice.port;
// Protokoll nach Sportart benannt, nicht nach dem tatsächlichen Port: So findet man es auch nach einem Wechsel
const LOG_PORT = portChoice.explicit ? PORT0 : DEFAULT_PORTS[PORT_KIND];
if (args.includes('--hintergrund')) process.exit(await launchInBackground({script: fileURLToPath(import.meta.url), args, port: PORT0, kind: portChoice.explicit ? null : PORT_KIND, logPort: LOG_PORT, root: ROOT, dataDir: DATA, moved: portChoice.moved ? portChoice.from : null}));
// Direkt gestartet, aber ZIDEKICK läuft schon auf dem Port: nur dessen Steuerung öffnen
if (portChoice.running && !args.includes('--im-hintergrund') && !args.includes('--nachspielen')) {
    if (!nativeLauncher) console.log(`ZIDEKICK läuft schon (Port ${PORT0}).`); // stdout gehört sonst der Mac-App
    if (!args.includes('--ohne-fenster')) openControl(`http://localhost:${PORT0}/steuerung`);
    if (!nativeLauncher) process.exit(0);
    // Auf dem Mac ist stdout eine Pipe und wird verzögert geschrieben: erst beenden, wenn die Zeile raus ist
    await new Promise(() => tellLauncher(`running ${PORT0}`, () => process.exit(0)));
}
const BACKGROUND = args.includes('--im-hintergrund');
// Erster Start mit dem festen Ordner: Daten einer älteren Version daneben übernehmen, bevor etwas gelesen wird
let adopted = null, adoptError = null;
if (!DATA_ARG) try { adopted = adoptOldData(DATA); } catch (e) { adoptError = e; }
const logBook = setupLogging(logFileFor(DATA, LOG_PORT), 600, nativeLauncher);
if (portChoice.busy) console.warn(`Port ${PORT0} ist belegt und kein freier Port in der Nähe gefunden.`);
console.log(`Datenordner: ${DATA}`);
if (adopted) console.log(`Daten der älteren Version übernommen aus ${adopted.from} (${adopted.copied.length} Dateien).`);
if (adopted?.failed.length) console.warn(`Nicht übernommen: ${adopted.failed.join(', ')}`);
if (adoptError) console.warn('Daten der älteren Version nicht übernommen:', adoptError.message);
// Einstellungen aus dem Kontrollfenster (/steuerung): Rad oder Laufen, Sprache. Bleiben gespeichert.
const SETTINGS_FILE = path.join(DATA, 'einstellungen.json');
// theme: Darstellung des Navis für alle Geräte – light, dark (dunkle Leisten) oder auto (wie das Gerät)
// hud: Werteleiste oben auf der Karte – ein-/ausgeblendet, welche Kacheln (feste Reihenfolge) und der
// Windschatten-Balken darunter. Gilt für alle Geräte.
// zwiftData, zwiftInstall: in der Steuerung angegebene Zwift-Ordner (null: selbst suchen, siehe zwiftpaths.mjs)
// units: Anzeige in metric (km, m, km/h) oder imperial (mi, ft, mph); gespeichert wird immer metrisch
// olderRides: FTP (W) und Gewicht (kg) für ältere Fahrten ohne eigene Werte (Datenseite), null bis zur Vorbelegung
const settings = {sport: 'ride', lang: 'de', units: 'metric', theme: 'light', hud: null, zwiftData: null, zwiftInstall: null, olderRides: null};
const THEMES = ['light', 'dark', 'auto'];
const UNITS = ['metric', 'imperial'];
const HUD_FIELDS = ['speed', 'power', 'wkg', 'ftp', 'cadence', 'heartrate', 'gear', 'grade', 'climb'];
const HUD_MAX = 5; // mehr Kacheln passen auf dem Handy nicht lesbar nebeneinander
const HUD_DEFAULT = {show: true, fields: ['speed', 'power', 'heartrate', 'gear', 'grade'], draft: false};
function cleanHud(h) {
    // Reihenfolge wie gewählt (in der Steuerung per Ziehen); nur bekannte Werte, jeder einmal
    const fields = Array.isArray(h?.fields) ? [...new Set(h.fields)].filter(f => HUD_FIELDS.includes(f)).slice(0, HUD_MAX) : HUD_DEFAULT.fields;
    return {show: h?.show !== false, fields, draft: !!h?.draft};
}
try { Object.assign(settings, JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))); } catch { /* noch keine gespeichert */ }
function saveSettings() {
    if (DEMO) return; // Demo-Server ändern die Einstellungen des echten Navis nicht
    try { fs.mkdirSync(path.dirname(SETTINGS_FILE), {recursive: true}); // Mit --laufen gestartet und Sportart nicht selbst umgestellt: gespeicherte Sportart behalten
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify({...settings, sport: sportChosen ? settings.sport : savedSport}, null, 2)); }
    catch (e) { console.warn('Einstellungen nicht gespeichert:', e.message); }
}
// Laufen: Lauf- statt Radrouten, Pace statt Tempo, ohne Leistung, Gang und Abbiegeautomatik.
// Sonst derselbe Code. Umschaltbar im Kontrollfenster; --laufen startet gleich im Laufmodus.
const RUN_ARG = args.includes('--laufen');
const savedSport = settings.sport === 'run' ? 'run' : 'ride';
let sportChosen = !RUN_ARG; // Sportart stammt aus der Steuerung (nicht nur vom Startschalter)
if (RUN_ARG) settings.sport = 'run';
if (!['ride', 'run'].includes(settings.sport)) settings.sport = 'ride';
let RUN = settings.sport === 'run';
setRunning(RUN);
setLang(settings.lang);
if (!THEMES.includes(settings.theme)) settings.theme = 'light';
if (!UNITS.includes(settings.units)) settings.units = 'metric';
settings.hud = cleanHud(settings.hud ?? HUD_DEFAULT);
const PORT = PORT0;
// Zwift lässt nur eine begrenzte Zahl Abfragen pro Minute zu: Bei 1 s Abstand sperrt der Server
// nach etwa 45 s für rund eine halbe Minute. 2 s liefen über 20 Minuten ohne Aussetzer.
const POLL_MS = Math.max(1000, +argVal('--poll', 2000));
const HTTPS_PORT = +argVal('--https-port', PORT + 656); // 8787 -> 9443
const PROBE_PORT = HTTPS_PORT + 100; // Prüfung, ob das Gerät dem Zertifikat vertraut (9543, siehe makeProbeCert)
const DEMO = args.includes('--demo');
// Abbiegen per Tipp (Tastendruck am Zwift-PC); mit --nur-lesen abgeschaltet
// Beim Nachspielen ein Ersatz, der nur so tut: Er drückt nie eine Taste (Zwift läuft evtl. nebenher),
// sondern schreibt mit, welche Taste wann (Zeit der Mitschrift) an welcher Kreuzung gedrückt würde.
// Zwifts Auswahl im Abbiegefenster bildet er nach, wie an echten Fahrten beobachtet: Jede Taste
// verschiebt sie um eine Stelle, am Rand bleibt sie stehen, und Zwift meldet sie im Log. Bei drei
// Möglichkeiten beginnt sie in der Mitte (so braucht „geradeaus“ wirklich mehrere Schritte), außer
// ein Test legt sie mit {preselect} fest (Zwifts eigene Route kann sie auf einen Rand legen).
const steer = REPLAY_FILE ? {available: true, arrow: null, sent: [], sel: null, drop: 0, pre: null,
        async send(dir) {
            const z = log.turnList().length ? log.turnList() : ride.auto.zt?.length ? ride.auto.zt : turnWindow();
            let zwift = null;
            if (this.drop > 0) this.drop--; // Zwift schluckt die Taste: keine Wirkung, keine Zeile im Log
            else if (z.length) {
                if (this.sel == null) this.sel = this.pre != null ? Math.min(this.pre, z.length - 1) : z.length === 3 ? 1 : 0;
                this.sel = Math.max(0, Math.min(z.length - 1, this.sel + (dir === 'left' ? -1 : 1)));
                const ZW = {left_turn: 'LEFT', straight: 'STRAIGHT', right_turn: 'RIGHT'}[z[this.sel]];
                log._line(`[Nachspielen] Player manually selected a branch direction ${ZW}`);
                zwift = log.branch?.dir ?? null;
            }
            this.sent.push({dir, t: replay.rows[replay.pos - 1]?.t ?? null, junction: ride.auto.done, zwift});
            return {ok: true};
        },
        async learnArrow() { return {ok: false}; }, forgetArrow() { return {ok: true}; }}
    : args.includes('--nur-lesen') ? null : new Steer(path.join(DATA, 'steer.json'));
const DEMO_HASH = +argVal('--demo', 2196019512) || 2196019512;
const DEMO_SPEEDUP = +argVal('--speedup', 20);

// Zwifts Ordner (siehe zwiftpaths.mjs): Startoption, sonst der in der Steuerung gespeicherte, sonst
// die üblichen Orte. Fehlt einer, startet ZIDEKICK trotzdem; die Steuerung fragt dann nach dem Ordner.
const zwift = {data: null, dataSource: null, install: null, installSource: null};
function locateZwift() {
    const d = findDataDir({arg: argVal('--zwift-daten', null), saved: settings.zwiftData});
    const i = findInstallDir({arg: zwiftInstallArg(), saved: settings.zwiftInstall});
    Object.assign(zwift, {data: d.dir, dataSource: d.source, install: i.dir, installSource: i.source});
    setZwiftInstall(zwift.install);
}
locateZwift();
// Gelernte Lagen von Wertungen (aus Zwifts Zeitmessung) gehen den Angaben der Routendaten vor.
// Im Testpaket liegen in vorgaben/ Gelerntes und eine Beispielroute (siehe tools/make-package.mjs);
// im Entwicklungsordner gibt es den Ordner nicht.
const SEED = path.join(ROOT, 'vorgaben');
const learner = new SegmentLearner(path.join(DATA, 'wertungen.json'), path.join(SEED, 'wertungen.json'));
// Routendaten; ohne Zwift-Ordner leer (dann zeigt die Karte keine Route, bis der Ordner angegeben ist)
function readRoutes() {
    let d = {source: null, byHash: new Map(), byWorld: new Map()};
    if (zwift.data || zwift.install) try {
        d = loadRoutes(zwift.data || '', learner.byWorld(), zwift.install);
        fixPortalLeadins(d);
    } catch (e) { console.warn(`Routendaten: ${e.message}`); }
    return d;
}
const db = readRoutes();
const history = [];  // Positionsverlauf der letzten Zeit, zum Lernen von Wertungen
let segVer = 0;      // zählt hoch, wenn sich Wertungen geändert haben: Die Anzeige lädt sie dann neu
const api = new ZwiftAPI(path.join(DATA, 'token.json'));
// Beim Nachspielen liest das Navi nicht Zwifts echtes Log; Log-Zeilen kommen aus der Mitschrift.
const log = new ZwiftLog(REPLAY_FILE || !zwift.data ? path.join(DATA, 'kein-zwift') : zwift.data);
if (REPLAY_FILE) log.live = true;
const replay = REPLAY_FILE ? {rows: fs.readFileSync(REPLAY_FILE, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l)), pos: 0} : null;
// Eigene Routen aus dem Planer (Demo: eigene Datei, damit Versuche die echten Routen nicht berühren)
const own = new OwnRoutes(path.join(DATA, args.includes('--demo') ? 'eigene-routen-demo.json' : 'eigene-routen.json'), path.join(SEED, 'eigene-routen.json'));
// Bei Fahrtbeginn gelernte echte Startpunkte der Zwift-Routen (für Fähnchen und Einstiegsvorschläge).
// Die Demo liest sie nur und lernt nichts dazu.
// Gespeicherte Länge und Höhenmeter an den aktuellen Planer angleichen (beim Start und nach neuen Routendaten)
function refreshOwnLengths() {
    const n = own.refreshLengths(r => {
        const routes = db.byWorld.get(r.world);
        if (!routes || !Array.isArray(r.waypoints) || r.waypoints.length < 2) return null;
        try { const p = planRoute(routes, r.waypoints, {loop: !!r.loop}); return p.error ? null : p; } catch { return null; }
    });
    if (n) console.log(`Eigene Routen: Länge und Höhenmeter bei ${n} neu berechnet`);
}
refreshOwnLengths();
const starts = new LearnedStarts(path.join(DATA, 'startpunkte.json'), path.join(SEED, 'startpunkte.json'));
setLearnedStarts(h => starts.get(h));

// Welche Routen Zwifts Routenauswahl anbietet (für die Einstiegsvorschläge des Planers): aus Zwifts
// Spielkatalog, nur lesend abgerufen und in data/zwift-routenauswahl.json zwischengespeichert.
// Höchstens einmal am Tag neu, solange man angemeldet ist.
const MENU_FILE = path.join(DATA, 'zwift-routenauswahl.json');
const routeMenu = {at: 0, trying: false, map: null};
try {
    const c = JSON.parse(fs.readFileSync(MENU_FILE, 'utf8'));
    applyRouteMenu(db, routeMenu.map = new Map(c.routes.map(([id, ev]) => [id, {eventsOnly: !!ev}])));
    routeMenu.at = c.at || 0;
} catch { /* noch kein Katalog: Schätzung aus den Routendaten */ }

// Zwift-Ordner in der Steuerung angegeben: prüfen, speichern und gleich nutzen (ohne Neustart).
// Neu gelesen wird nur, was sich geändert hat: Routendaten und Log bzw. Straßennetz und Landkarte.
function useZwiftFolder(input) {
    const c = checkFolder(input);
    if (!c.data && !c.install) return {ok: false, error: c.error === 'relativ'
        ? tx('Bitte den vollständigen Pfad angeben, z. B. {ex}.', 'Please enter the full path, e.g. {ex}.', {ex: process.platform === 'win32' ? 'D:\\Zwift' : '/Applications/Zwift.app'})
        : c.error === 'fehlt' ? tx('Diesen Ordner gibt es nicht: {dir}', 'This folder does not exist: {dir}', {dir: c.dir})
        : tx('In {dir} liegt weder Zwifts Log.txt noch Zwifts Programm ({sub}).', 'Neither Zwift’s Log.txt nor Zwift’s program ({sub}) is in {dir}.', {dir: c.dir, sub: path.join('assets', 'Worlds')})};
    const before = {data: zwift.data, install: zwift.install};
    if (c.data) settings.zwiftData = c.data;
    if (c.install) settings.zwiftInstall = c.install;
    saveSettings();
    // Startoptionen gelten nur bis zum nächsten Start; jetzt zählt die Angabe aus der Steuerung
    if (c.data) Object.assign(zwift, {data: c.data, dataSource: 'gespeichert'});
    if (c.install) { Object.assign(zwift, {install: c.install, installSource: 'gespeichert'}); setZwiftInstall(c.install); }
    if (zwift.data !== before.data || zwift.install !== before.install) {
        Object.assign(db, readRoutes());
        if (routeMenu.map) applyRouteMenu(db, routeMenu.map);
        refreshOwnLengths();
    }
    if (zwift.data !== before.data) {
        if (!REPLAY_FILE && zwift.data) log.setDir(zwift.data);
        console.log(`Zwift-Daten: ${zwift.data} (${db.byHash.size} Routen)`);
    }
    if (zwift.install !== before.install) {
        networks.clear(); terrains.clear(); resetPortal();
        console.log(`Zwift-Programm: ${zwift.install}`);
    }
    if (zwift.data !== before.data || zwift.install !== before.install) makeLand();
    return {ok: true, found: {data: !!c.data, install: !!c.install}};
}
function zwiftInfo() {
    return {data: zwift.data, dataSource: zwift.dataSource, routes: db.byHash.size, log: !!zwift.data && hasLog(zwift.data),
        install: zwift.install, installSource: zwift.installSource, platform: process.platform};
}
// Daten einer älteren Version von Hand übernehmen (Steuerung, „Deine Daten“): ergänzt nur, Vorhandenes
// bleibt. Gilt sofort, ohne Neustart; sonst überschriebe der Stand im Speicher das Übernommene wieder.
function adoptFolder(input) {
    const c = checkOldFolder(input);
    if (!c.data || path.resolve(c.data) === DATA) return {ok: false, error: c.error === 'relativ'
        ? tx('Bitte den vollständigen Pfad angeben, z. B. {ex}.', 'Please enter the full path, e.g. {ex}.', {ex: process.platform === 'win32' ? 'D:\\ZIDEKICK-0.6.1' : '~/Downloads/zidekick-main'})
        : c.error === 'fehlt' ? tx('Diesen Ordner gibt es nicht: {dir}', 'This folder does not exist: {dir}', {dir: c.dir})
        : tx('In {dir} liegen keine Daten einer älteren ZIDEKICK-Version.', 'There is no data of an older ZIDEKICK version in {dir}.', {dir: c.dir})};
    const hadSettings = fs.existsSync(SETTINGS_FILE);
    const r = mergeOldData(c.data, DATA);
    own.list = new OwnRoutes(own.file, path.join(SEED, 'eigene-routen.json')).list;
    Object.assign(learner, new SegmentLearner(learner.file, path.join(SEED, 'wertungen.json')));
    Object.assign(starts, new LearnedStarts(starts.file, path.join(SEED, 'startpunkte.json')));
    for (const [w, routes] of db.byWorld) mapSegments(routes, learner.byWorld()[w]);
    segVer++;
    if (!api.loggedIn) Object.assign(api, new ZwiftAPI(api.tokenFile));
    if (!hadSettings) try {
        const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
        Object.assign(settings, {zwiftData: s.zwiftData ?? settings.zwiftData, zwiftInstall: s.zwiftInstall ?? settings.zwiftInstall});
        applySettings(s);
    } catch { /* keine Einstellungen übernommen */ }
    console.log(`Daten übernommen aus ${r.from}: ${r.routes} Routen, ${r.copied.length} Dateien.`);
    if (r.failed.length) console.warn(`Nicht übernommen: ${r.failed.join(', ')}`);
    return {ok: true, routes: r.routes, signedIn: api.loggedIn, failed: r.failed};
}
// Windows: Ordner im gewohnten Auswahlfenster wählen (öffnet sich am Zwift-PC, nur von dort aus)
function pickFolder(title = 'Zwift') {
    if (process.platform !== 'win32') return Promise.resolve(null);
    const ps = `Add-Type -AssemblyName System.Windows.Forms; $o = New-Object System.Windows.Forms.Form -Property @{TopMost=$true};
$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${title}'; $d.ShowNewFolderButton = $false;
if ($d.ShowDialog($o) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $d.SelectedPath }`;
    return new Promise(resolve => {
        let out = '';
        const p = spawn('powershell', ['-NoProfile', '-STA', '-Command', ps], {windowsHide: true});
        p.stdout.on('data', d => out += d);
        p.on('error', () => resolve(null));
        p.on('exit', () => resolve(out.trim() || null));
    });
}
async function refreshRouteMenu() {
    if (DEMO || routeMenu.trying || !api.loggedIn || Date.now() - routeMenu.at < 24 * 3600e3) return;
    routeMenu.trying = true;
    try {
        const menu = routeMenuFromGameInfo(await api.getGameInfo());
        if (menu.size > 50) {
            applyRouteMenu(db, routeMenu.map = menu);
            routeMenu.at = Date.now();
            fs.mkdirSync(path.dirname(MENU_FILE), {recursive: true});
            fs.writeFileSync(MENU_FILE, JSON.stringify({at: routeMenu.at, routes: [...menu].map(([id, m]) => [id, m.eventsOnly ? 1 : 0])}));
            console.log(`Zwifts Routenauswahl gelesen: ${menu.size} Routen`);
        }
    } catch (e) {
        routeMenu.at = Date.now() - 23 * 3600e3; // in einer Stunde noch einmal
        console.warn('Zwifts Routenauswahl nicht lesbar:', e.message);
    } finally { routeMenu.trying = false; }
}

// Zwifts courseId -> Nummer des Welt-Ordners: COURSE_TO_WORLD aus archive.mjs (nur als Ersatz, wenn das Log keine Welt nennt).

// Fahrt-Zustand (Navi-Route, Spur, Automatik, Aussetzer …): siehe ride.mjs
const ride = new Ride();
const dataAge = new DataAge(); // Alter von Zwifts Daten ohne PC-Uhr
let status ={ts: Date.now(), mode: DEMO ? 'demo' : 'live', sport: settings.sport, lang: getLang(), units: settings.units, theme: settings.theme, hud: settings.hud, auth: api.loggedIn, riding: false, route: null};
let pollDelay = POLL_MS;
let fetchMs = 0; // Dauer der letzten Positionsabfrage
let errorCount = 0; // fehlgeschlagene Abfragen in Folge
const clients = new Set();

function publish(patch) {
    status = {...patch, ts: Date.now(), mode: DEMO ? 'demo' : 'live', sport: settings.sport, lang: getLang(), units: settings.units, theme: settings.theme, hud: settings.hud, segVer, steer: !!steer?.available, steerArrow: !!steer?.arrow,
        zwiftTurns: !DEMO && log ? turnWindow() : null}; // null = unbekannt (Demo)
    const msg = `data: ${JSON.stringify(status)}\n\n`;
    for (const res of clients) res.write(msg);
}

// Durchschnittswerte der laufenden Fahrt.
// Tempo: direkt aus Zwifts Zählern (Strecke und Zeit seit Fahrtbeginn), gilt also für die ganze
// Fahrt. Leistung und Puls liefert Zwift nicht als Mittel: Die App gewichtet jeden Messwert mit
// der Zeit bis zur nächsten Messung (0 W beim Rollen zählt mit, Puls 0 = kein Sensor zählt nicht).
// Sie zählen erst ab dem Start der App; "since" sagt, ab welcher Fahrtsekunde.
const avg = {last: null};
// Gewicht (kg) und FTP (W) aus dem Zwift-Profil, für W/kg und % FTP im HUD
let athlete = {weight: null, ftp: null};
// Für die Mitschrift: FTP (W) und Gewicht (kg, Zwift liefert Gramm, umgerechnet in zwiftapi.mjs); Unplausibles als null
function rideAthlete() {
    const ftp = typeof athlete.ftp === 'number' && athlete.ftp > 0 ? athlete.ftp : null;
    const kg = typeof athlete.weight === 'number' && athlete.weight >= 30 && athlete.weight <= 200 ? Math.round(athlete.weight * 10) / 10 : null;
    return {ftp, kg};
}
// --- Fahrtenarchiv für die Datenseite (siehe archive.mjs) ---
// Abgeleitet aus fahrt.jsonl, daher nicht unter den persönlichen Daten (datadir.mjs). Läuft 60 s nach
// dem Start, danach alle 5 min, nie während einer Fahrt (Navigation geht vor); Fehler nur ins Protokoll.
// Demo nur mit --daten (Tests): die Demo-Fahrt ist bloß vorgeführt und hält das Archiv nicht auf.
// Beim Nachspielen nie.
const ARCHIVE_ON = !REPLAY_FILE && (!DEMO || !!DATA_ARG);
// running: Lauf im Gang; again: danach gleich noch einmal; rebuild: nächster Lauf baut alles neu; ran: lief schon
const archive = {running: false, again: false, rebuild: false, ran: false};
// Eigene Routen für die Zuordnung: die echten (die Demo liest sonst ihre eigene Datei)
function ownRoutesNow() {
    if (!DEMO) return own.list;
    try { const l = JSON.parse(fs.readFileSync(path.join(DATA, 'eigene-routen.json'), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; }
}
const olderRides = () => ({ftp: settings.olderRides?.ftp ?? null, kg: settings.olderRides?.kg ?? null});
// Vorbelegung der Werte für ältere Fahrten mit dem Zwift-Profil, einmalig; true, wenn gesetzt
function prefillOlderRides() {
    if (settings.olderRides) return false;
    const a = rideAthlete();
    if (a.ftp == null && a.kg == null) return false;
    settings.olderRides = a;
    saveSettings();
    return true;
}
// Archiv aktualisieren, falls erlaubt und nicht schon im Gang; true, wenn ein Lauf begonnen hat
function runArchive() {
    if (!ARCHIVE_ON || archive.running || (status.riding && !DEMO)) return false;
    if (prefillOlderRides()) archive.rebuild = true;
    const rebuild = archive.rebuild;
    Object.assign(archive, {running: true, rebuild: false, ran: true});
    let job;
    try { job = updateArchive({dataDir: DATA, zwiftDataDir: zwift.data, ownRoutes: ownRoutesWithArchive(DATA, ownRoutesNow()), defaults: olderRides(), rebuild}); }
    catch (e) { job = Promise.reject(e); }
    job.then(r => {
        if (r.added || rebuild) console.log(`Fahrtenarchiv: ${r.added} neue Fahrt${r.added === 1 ? '' : 'en'}${rebuild ? ' (neu aufgebaut)' : ''}`);
        if (r.activities?.fitRead) console.log(`Zwift-Fahrten: ${r.activities.count} insgesamt, ${r.activities.fitRead} FIT-Datei${r.activities.fitRead === 1 ? '' : 'en'} gelesen`);
    }).catch(e => {
        if (rebuild) archive.rebuild = true; // beim nächsten Lauf nachholen
        console.warn(`Fahrtenarchiv nicht aktualisiert: ${e.message}`);
    }).finally(() => {
        archive.running = false;
        if (archive.again) { archive.again = false; runArchive(); }
    });
    return true;
}
// Lauf anstoßen; läuft schon einer, gleich danach noch einmal (während einer Fahrt: beim nächsten Takt)
function requestArchive() {
    if (!runArchive() && archive.running) archive.again = true;
}
// Routenliste und Gesamtwerte für die Datenseite (ohne Werte je Fahrt).
// Je Route die Welt (Nummer des Welt-Ordners, für den Weltfilter): eigene Route aus eigene-routen.json,
// Zwift-Route aus der neuesten Fahrt (courseId der Mitschrift), sonst aus Zwifts Routendaten (nach Namen).
// partial: Zahl der Teilrunden; partialFrom: ihr Anteil beim Beginn, wenn alle gleich (sonst null).
const GROUP_ORDER = ['own', 'zwift', 'portal'];
function zwiftWorlds() {
    const m = new Map();
    for (const r of db.byHash.values()) if (!r.own && !r.portal && r.name && !m.has(r.name)) m.set(r.name, r.world);
    return m;
}
// totals: Gesamtzahlen aus den ganzen Zwift-Aktivitäten (activities.mjs), dazu Runden ohne Aktivität;
// rides = Zahl der Aktivitäten, first = Beginn der ersten (Zeile „Meine Fahrten“ in der Steuerung).
// weeks: km je Woche der letzten 8 Wochen (Mini-Balken der Steuerung).
function archiveOverview(records = listRecords(DATA), acts = listActivities(DATA)) {
    const ownNow = new Map(ownRoutesNow().map(r => [r.id, r])), zw = zwiftWorlds();
    const {totals, weeks} = activityTotals(acts, records);
    const byKey = new Map();
    for (const r of records) {   // nach Start geordnet: der zuletzt gesehene Name ist der neueste
        let e = byKey.get(r.routeKey);
        if (!e) byKey.set(r.routeKey, e = {routeKey: r.routeKey, group: r.group, name: r.name, deleted: false, attempts: 0, laps: 0, nearly: 0, partial: 0, partialFrom: null, world: null});
        e.name = r.name;
        if (r.world != null) e.world = r.world;
        e.attempts++;                                   // jeder Versuch (volle Runde) zählt
        e.laps = Math.max(e.laps, r.laps || 1);         // meiste Runden einer Fahrt („4 Runden“)
        if (r.nearly) e.nearly++;
        if (r.partial) { e.partialFrom = e.partial && e.partialFrom !== r.partial ? null : r.partial; e.partial++; }
    }
    // eigene Routen: aktueller Name; nicht mehr vorhanden: gelöscht (Fahrten bleiben)
    for (const e of byKey.values()) if (e.group === 'own') {
        const o = ownNow.get(e.routeKey.slice(4));
        if (o) { e.name = o.name; e.world = o.world ?? e.world; } else e.deleted = true;
    } else if (e.group === 'zwift' && e.world == null && zw.has(e.name)) e.world = zw.get(e.name);   // Welt der Fahrt geht vor
    const routes = [...byKey.values()].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)
        || b.attempts - a.attempts || String(a.name).localeCompare(String(b.name)));
    // Namen der Welten, die bei Routen (auch Climb Portal: Welt, von der aus er gefahren wurde) oder Aktivitäten
    // vorkommen; Video-Fahrten unter „Zwift Video“
    const worlds = {};
    const worldLabel = w => w === VIDEO_WORLD ? 'Zwift Video' : WORLD_NAMES[w] ?? null;
    for (const e of routes) if (e.world != null) worlds[e.world] = worldLabel(e.world);
    for (const a of acts) if (a.world != null) worlds[a.world] = worldLabel(a.world);
    return {routes, totals, weeks, worlds};
}
// Übersicht der Datenseite: rides = alle Runden kompakt (ohne km, q, Wertungen), Name und Welt wie in der
// Routenliste; Werte ohne Daten (kein Leistungsmesser, kein Puls) als null. activities = ganze Zwift-Aktivitäten
// (Gesamtzahlen, Wochen, Zonen), on = Anteile auf zählbaren Routen je Gruppe (abgebrochene Runden), ohne Mitschrift null. Summen, Bestwerte und Wochen rechnet die Seite.
function archiveRides() {
    const records = listRecords(DATA), acts = listActivities(DATA), routes = new Map(archiveOverview(records, acts).routes.map(e => [e.routeKey, e]));
    const pos = v => (Number.isFinite(v) && v > 0 ? v : null);
    const rides = records.map(r => {
        const e = routes.get(r.routeKey), w = r.avg?.w != null, st = r.stats || {};
        return {id: r.id, routeKey: r.routeKey, group: r.group, name: e?.name ?? r.name, world: e?.world ?? r.world ?? null,
            start: r.start, time: r.time || 0, dist: r.dist || 0, ascent: r.ascent || 0, partial: r.partial || null, nearly: !!r.nearly,
            avg: {w: r.avg?.w ?? null},
            stats: {maxW: w ? pos(st.maxW) : null, maxV: r.avg?.v != null ? pos(st.maxV) : null, maxH: r.avg?.h != null ? pos(st.maxH) : null,
                best: Object.fromEntries(['5s', '1min', '5min', '20min'].map(k => [k, w ? pos(st.best?.[k]) : null]))},
            zones: Array.isArray(r.zones) ? r.zones : null, ftp: r.ftp ?? null, kg: r.kg ?? null};
    });
    const activities = acts.map(a => ({id: a.id, start: a.start, end: a.end, time: a.time || 0, dist: a.dist || 0, ascent: a.ascent || 0,
        world: a.world ?? null, zones: Array.isArray(a.zones) ? a.zones : null, source: a.source, ftp: a.ftp ?? null, kg: a.kg ?? null,
        on: a.on && typeof a.on === 'object' ? a.on : null}));
    return {rides, activities};
}
// Alle Fahrten einer Route mit allen Werten; null bei unbekannter Route
function archiveRoute(key) {
    if (typeof key !== 'string' || !key) return null;
    const rides = listRecords(DATA).filter(r => r.routeKey === key).map(r => readRecord(DATA, r.id)).filter(Boolean);
    if (!rides.length) return null;
    const last = rides.at(-1);
    const entry = last.group === 'own' ? ownRoutesNow().find(r => r.id === key.slice(4)) : null;
    // aktuelle Version: die der eigenen Route heute, wenn sie schon gefahren wurde, sonst die der neuesten Fahrt;
    // Altfahrten (Version aus der Rundenlänge) gleicher Länge gehören dazu (routeVersions in archive.mjs)
    const {versions, current} = routeVersions(rides, entry ? routeVersion(entry.waypoints) : null);
    return {name: entry?.name ?? last.name, group: last.group, versions, current, rides, segBest: segmentBests(rides)};
}
// Bestzeit je Wertung über alle Runden aller Routen (Wertungen gleichen Namens in derselben Welt sind dieselbe
// Strecke, auch wenn mehrere Routen sie teilen). Nur für die Wertungen, die in den Fahrten dieser Route vorkommen.
// Schlüssel: Name der Wertung; Wert: {seconds, watts, start, id, lap, laps, route, routeKey}
function segmentBests(rides, records = listRecords(DATA)) {
    const world = rides.at(-1)?.world ?? null, names = new Set(rides.flatMap(r => (r.segs || []).map(g => g.name)));
    const best = {};
    if (!names.size) return best;
    for (const r of records) {
        if (world != null && r.world != null && r.world !== world) continue;
        for (const g of r.segs || []) {
            if (!names.has(g.name) || !(g.seconds > 0)) continue;
            const b = best[g.name];
            if (b && b.seconds <= g.seconds) continue;
            best[g.name] = {seconds: g.seconds, watts: g.watts ?? null, start: r.start, id: r.id, lap: r.lap ?? null, laps: r.laps ?? null, route: r.name, routeKey: r.routeKey};
        }
    }
    return best;
}
// Eingabe für FTP bzw. Gewicht: leer = null, sonst Zahl im Bereich, gerundet; ungültig: undefined
function olderValue(v, lo, hi, digits) {
    if (v == null || v === '') return null;
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < lo || n > hi) return undefined;
    return Math.round(n * 10 ** digits) / 10 ** digits;
}

// Wertungen aus Zwifts Log ('segment'), die noch in keine Zeile der Mitschrift geschrieben sind
const segPending = [];
function averages(state) {
    const t = state.time, d = state.distance;
    if (t == null || d == null) return null;
    const a = avg, l = a.last;
    if (!l || t < l.t || d < l.d - 50) Object.assign(a, {since: t, pw: 0, pwT: 0, hr: 0, hrT: 0}); // neue Fahrt
    else {
        const dt = t - l.t;
        if (dt > 0 && (dt <= 30 || DEMO)) { // längere Lücke (App aus, Abbruch): nicht mitzählen; Demo läuft im Zeitraffer
            if (l.power != null) { a.pw += l.power * dt; a.pwT += dt; }
            if (l.hr > 0) { a.hr += l.hr * dt; a.hrT += dt; }
        }
    }
    a.last = {t, d, power: state.power, hr: state.heartrate};
    return {
        speed: t > 0 ? d / t * 3.6 : null,
        power: a.pwT >= 5 ? Math.round(a.pw / a.pwT) : null,
        heartrate: a.hrT >= 5 ? Math.round(a.hr / a.hrT) : null,
        time: t, since: a.since,
    };
}

function routeMeta(r) {
    return r && {hash: r.hash, name: r.name, world: r.world, loop: r.loop, own: !!r.own, ...(r.portal ? {portal: true, down: !!r.down, mapM: r.mapM ?? null} : {})};
}

// Eigene Route (Planer) als Navi-Route bereitstellen: aus den Wegpunkten neu berechnet und unter
// ihrer Kennung (siehe ownHash) zu den Routen gelegt. Ergebnis: Route oder {error}.
function ownRoute(id) {
    const entry = own.get(id);
    if (!entry) return {error: tx('Route unbekannt', 'Unknown route')};
    if ((entry.sport || 'ride') !== settings.sport) return {error: tx('Die Route ist für die andere Sportart geplant.', 'This route was planned for the other sport.')};
    const routes = db.byWorld.get(entry.world);
    if (!routes) return {error: tx('Welt unbekannt', 'Unknown world')};
    const r = ownToRoute(routes, entry);
    if (r.error) return r;
    db.byHash.set(r.hash, r);
    return r;
}
// Gewählte eigene Route nach Speichern oder Löschen im Planer neu aufbauen bzw. abwählen
// Nächster Einstieg einer eigenen Route für die Steuerung: die Zwift-Route mit der kürzesten Anfahrt zum
// Startpunkt, wie der Planer sie als erste vorschlägt. Zwischengespeichert je Route und Speicherstand; neu
// gelernte Startpunkte (startsLearned) rechnen alles neu.
let startsLearned = 0;
const ownStartCache = new Map();
function ownStart(r) {
    const key = `${r.saved}|${r.loop}|${startsLearned}`, hit = ownStartCache.get(r.id);
    if (hit?.key === key) return hit.start;
    let start = null;
    const routes = db.byWorld.get(+r.world);
    if (routes && r.waypoints?.length >= 2) {
        try {
            const plan = planRoute(routes, r.waypoints, {loop: !!r.loop});
            const s = plan.error ? null : startSuggestions(routes, r.waypoints[0], plan.startFwd, 1)[0];
            if (s) start = {name: s.routes[0].name, approach: s.approach, more: s.routes.length - 1};
        } catch (e) { console.warn('Einstieg für', r.name, e.message); }
    }
    ownStartCache.set(r.id, {key, start});
    return start;
}

function refreshOwn(id, removed = false) {
    const h = ownHash(id);
    if (ride.manualHash !== h) { db.byHash.delete(h); return; }
    const gone = removed || !!ownRoute(id).error;
    if (gone) db.byHash.delete(h);
    ride.ownChanged(h, {gone}); // neu einrasten
}

function useRoute(route, joined = false) {
    if (ride.useRoute(route, joined)) console.log(`Route: ${route.name} (Welt ${route.world}, ${(route.lap.length / 1e5).toFixed(1)} km je Runde)`);
}

// --- Automatisch abbiegen (siehe autosteer.mjs) ---
// Nur auf einer im Navi gewählten Route, die nicht Zwifts Route ist, und nur, solange man auf ihr
// fährt. Je Abbiegefenster höchstens ein Tastendruck; danach wird Zwifts Vormerkung geprüft.
const auto = ride.auto;
// Jede Meldung der Automatik landet auch in data/automatik.log (nur lokal, für die Fehlersuche),
// zusammen mit dem, was zu dem Zeitpunkt bekannt ist.
function autoLog(what, extra = {}) {
    if (DEMO) return;
    try {
        fs.mkdirSync(DATA, {recursive: true});
        const file = path.join(DATA, 'automatik.log');
        const entry = {t: new Date().toISOString(), what, ...extra};
        if (MAC) {
            delete entry.manual;
            delete entry.zwiftRoute;
            appendMacLog(file, JSON.stringify(entry) + '\n');
        } else fs.appendFileSync(file, JSON.stringify(entry) + '\n');
    } catch { /* nur Mitschrift */ }
}
function autoNote(text, extra) { auto.note = text; auto.noteAt = Date.now(); autoLog(text, extra); }

// ← / → an Zwift geben und auf Zwifts Bestätigung im Log warten ("Player manually selected a branch").
// Erst nur die Taste: Im Abbiegefenster zeigt Zwift die Abzweigungen schon, ein Klick davor kann die
// Taste in die Aktionsleiste umlenken (so in Paris beobachtet). Bestätigt Zwift nicht, ein zweiter
// Versuch mit derselben Taste: Am 23.11.2026 schluckte Zwift den ersten Tipp ohne jede Zeile im Log,
// der zweite gut eine Sekunde später wirkte sofort. Eine angenommene Taste meldet Zwift sonst immer
// binnen 0,4 s; ohne Meldung hat die erste also nichts verschoben. Danach noch ein Versuch mit Klick
// auf den eingerichteten Routenpfeil (falls eingerichtet). Jeder Versuch kommt ins Protokoll
// data/automatik.log.
let autoPress = null; // laufende Tastendrücke der Automatik (Promise), sonst null
async function pressTurn(dir, source) {
    const attempts = steer.arrow ? [false, false, true] : [false, false];
    let r = null;
    for (const [n, withClick] of attempts.entries()) {
        const t0 = Date.now();
        r = await steer.send(dir, {withClick, requestPermission: source === 'tipp' && n === 0});
        let confirmed = false;
        if (r.ok) {
            // Vor einem weiteren Versuch nur 1 s warten (das Fenster ist kurz), beim letzten 2 s
            const polls = n < attempts.length - 1 ? 4 : 8;
            for (let i = 0; i < polls && !confirmed; i++) {
                await new Promise(res => setTimeout(res, REPLAY_FILE ? 5 : 250)); // Nachspielen: Ersatz bestätigt sofort
                log.poll();
                confirmed = !!log.branch && log.branch.at >= t0;
            }
        }
        autoLog('Tastendruck', {source, key: dir, withClick, ok: r.ok, confirmed, foreground: r.fg ?? null, reason: r.reason ?? null,
            ms: Date.now() - t0, zwiftWindowOpen: log.turnList().length > 0, try: n + 1, zwiftDir: confirmed ? log.branch.dir : null});
        if (!r.ok) return r;
        if (confirmed) return {...r, confirmed: true, dir: log.branch.dir};
        // Fenster schon zu (laut Log bzw. Kreuzungstabelle): kein weiterer Versuch, sonst blättert die Taste in Zwifts Aktionsleiste
        if (!turnWindow().length) break;
    }
    return {...r, confirmed: false};
}
// Zwifts Abbiegefenster für ← / → per Tipp. Manche Sitzungen schreiben es nicht ins Log (23.11.2026:
// den ganzen Tag keine Zeile; an der Kreuzung Power Islands / Seafoam wurde der Tipp deshalb abgewiesen,
// obwohl Zwift die Taste annimmt). Dann gilt wie bei der Automatik das Fenster aus Zwifts
// Kreuzungstabelle an der zuletzt gemeldeten Stelle (siehe autoSteer).
function turnWindow() {
    const z = log ? log.turnList() : [];
    if (z.length) return z;
    const tw = auto.tableWin;
    return tw && Date.now() - tw.at < 5000 ? tw.zt : [];
}
function autoSteer(state, route, track, manual, zt, way = null) {
    // Beim Laufen wie beim Rad: Zwift nimmt ← / → dort genauso an (Kreuzungen zählen nur Lauf-Richtungen)
    // can: für diese Navi-Route grundsätzlich möglich; avail: jetzt zuständig (auf der Route eingerastet)
    const can = !!steer?.available && !!manual && (DEMO || log.route?.hash !== manual.hash);
    const avail = can && !!track && track.u != null && !track.offRoute;
    // onWay: noch nicht (wieder) auf der Route, aber der Weg dorthin ist bekannt (Anfahrt zum Start
    // einer eigenen Route, zurück nach Verlassen): Die Automatik folgt dem angezeigten Weg. Nicht beim
    // Wenden (das bleibt Sache des Fahrers) und nicht, solange man schon auf Straßen der Route fährt und
    // nur noch nicht eingerastet ist: Dort führt der Weg zum Start, gemeint ist aber meist die Route.
    let onWay = false;
    try { onWay = can && !avail && !!way && !(track && track.wrongWay) && !passesHere(route, state); } catch { /* ohne Weg */ }
    const active = avail || onWay;
    if (ride.autoFollows(manual)) autoLog('Automatik aus: gewählte Route gewechselt', {manual: manual?.name ?? null});
    let wr = null;
    try { wr = route ? worldRoads(route.world) : null; } catch { /* ohne Kreuzungstabelle */ }
    // Welche Kreuzung? Aus Zwifts Kreuzungstabelle, damit jede nur einmal behandelt wird, auch wenn
    // Zwifts Log das Fenster meldet und die Tabelle es ebenfalls kennt.
    const jn = wr && active ? junctionAt(wr, state) : null;
    // Auf dem Weg zur Route: Er wird bei jeder Messung neu berechnet und kann bei fast gleich langen
    // Wegen umspringen. Gedrückt wird nur, wenn zwei Messungen nacheinander an derselben Kreuzung
    // dieselbe Möglichkeit ergeben.
    let wayStable = false;
    if (onWay && jn) {
        let w = null;
        try { w = wayOption(wr, state, way); } catch { /* unklar */ }
        const cur = {key: jn.key, id: w?.id ?? null};
        wayStable = cur.id != null && auto.wayLast?.key === cur.key && auto.wayLast.id === cur.id;
        auto.wayLast = cur;
    } else auto.wayLast = null;
    // Für ← / → per Tipp (auch auf dem Weg zur Route): Fenster aus der Tabelle, falls Zwifts Log keins meldet
    try { auto.tableWin = {zt: (wr && junctionAt(wr, state)?.zt) || [], at: Date.now()}; } catch { auto.tableWin = null; }
    // Meldet Zwifts Log kein Abbiegefenster (kam in Paris vor), gilt das Fenster aus der Tabelle.
    let z = zt, fromTable = false;
    if (!z.length && !DEMO && jn && jn.zt.length) { z = jn.zt; fromTable = true; }
    if (z.length && !auto.open) { auto.win++; auto.winJn = jn?.key ?? null; }
    auto.open = z.length > 0;
    // Zwifts Fenster bleibt nach der Kreuzung manchmal eine Messung länger offen, obwohl die Tabelle schon
    // die nächste Kreuzung meldet. Dieses Fenster gehört noch zur alten: Die nächste ist erst dran, wenn ihr
    // eigenes Fenster aufgeht. Sonst galt sie als erledigt, und an ihr wurde nichts gedrückt (Makuri,
    // Straße 6 Richtung Farmland, Fahrt vom 09.12.2026).
    const stale = z.length > 0 && !fromTable && !!jn && auto.winJn != null && auto.winJn !== jn.key && !jn.zt.length;
    auto.zt = z; // geltendes Angebot (auch aus der Tabelle), für die Ersatz-Steuerung beim Nachspielen
    // Jede Durchfahrt einer Kreuzung zählt einzeln (Rundkurse kommen mehrmals an dieselbe)
    if (jn && jn.key !== auto.jnKey) { auto.jnKey = jn.key; auto.pass++; }
    const pass = jn ? `${jn.key}#${auto.pass}` : 'w' + auto.win;
    // Rastet man im selben Fenster auf der Route ein, entscheidet die Route neu – außer die Automatik hat
    // auf dem Weg dorthin schon gedrückt (eine zweite Taste würde Zwifts Auswahl weiterschieben).
    if (avail && auto.wayPressed === pass) auto.done = pass;
    // Kurz abseits und wieder eingerastet: Die Route entscheidet im selben Fenster neu (wie bisher;
    // im Kreisel bei Jungle Ruins war sie davor „unklar“ und danach eindeutig, Fahrt vom 20.11.2026)
    if (!avail && auto.done === pass) auto.done = null;
    const id = avail ? pass : pass + '~weg';
    if (z.length && !stale && auto.on && auto.done !== id && !active) {
        // Fenster offen, Automatik an, aber gerade nicht zuständig: Grund mitschreiben (einmal je Fenster)
        auto.done = id;
        autoLog('Fenster ohne Automatik', {zt: z, manual: manual?.name ?? null, zwiftRoute: log.route?.name ?? null,
            offRoute: track?.offRoute ?? null, u: track?.u ?? null, steer: !!steer?.available});
    }
    // Auf dem Weg zur Route mit unsicherem Weg: noch nicht entscheiden, die nächste Messung abwarten
    if (auto.on && active && auto.open && !stale && auto.done !== id && (avail || wayStable)) {
        auto.done = id;
        let d;
        try { d = avail ? decideTurn(wr, route, state, track, z) : decideWay(wr, state, way, z); } catch (e) { d = {key: null, reason: tx('Fehler: ', 'Error: ') + e.message}; }
        // Ohne Zwifts Angebot ist nur sicher, welche Seite (← / →), nicht ob es "geradeaus" heißt
        const q = t => tx('„{t}“', '“{t}”', {t});
        const what = fromTable ? (d.label ? q(d.label) : '') : d.want ? `${q(word(d.want))}${d.label ? ` (${d.label})` : ''}` : '';
        const ctx = {junction: id, zt: z, fromTable, onWay: !avail, road: state.roadId, rt: state.roadTime, fwd: state.forward, decision: d};
        const A = tx('Automatik: ', 'Auto: ');
        const arrow = d.middle ? tx('← / → schrittweise', '← / → step by step') : d.key === 'left' ? '←' : '→';
        if (!d.key) { if (d.reason) autoNote(A + d.reason, ctx); else autoLog('keine Wahl nötig', ctx); }
        else if (DEMO) autoNote(tx('Automatik (Demo, ohne Tastendruck): würde {arrow} drücken für {what}.', 'Auto (demo, no key press): would press {arrow} for {what}.', {arrow, what}));
        else {
            auto.expect = {want: fromTable && !d.middle ? null : d.want, label: d.label || null, what, at: Date.now(), busy: true};
            if (!avail) auto.wayPressed = pass;
            const ex = auto.expect;
            autoNote(A + tx('{arrow} für {what} …', '{arrow} for {what} …', {arrow, what}), ctx);
            // Nach jeder Meldung Zwifts die nächste Taste Richtung Ziel (höchstens drei Drücke). Nicht nur
            // für die Mitte: Zwifts Vorauswahl folgt seiner eigenen Route und kann am Rand stehen. In London
            // stand sie auf links (Big Ben), ein → ergab nur „geradeaus“ statt „rechts“ (Classique), und
            // man landete in Knightsbridge (Fahrt vom 01.12.2026). Ohne Zwifts Angebot (aus der Tabelle)
            // ist bei zwei Möglichkeiten nur die Seite sicher, nicht der Name; dann bleibt es beim Rand.
            const follow = d.middle || !fromTable || z.length === 3;
            autoPress = (async () => {
                let r = await pressTurn(d.key, 'auto');
                for (let n = 1; follow && n < 3 && r.ok && r.confirmed && (fromTable || log.turnList().length); n++) {
                    const k = nextKey(r.dir, d.want);
                    if (!k) break;
                    r = await pressTurn(k, 'auto');
                }
                return r;
            })().then(r => {
                ex.busy = false; autoPress = null;
                if (!r.ok) { if (auto.expect === ex) auto.expect = null; autoNote(A + r.reason); }
                else if (!r.confirmed) autoNote(A + tx('Zwift hat {arrow} nicht angenommen – bitte selbst wählen.', 'Zwift did not accept {arrow} – please choose yourself.', {arrow}));
            });
        }
    }
    // Hat Zwift vorgemerkt bzw. genommen, was die Automatik wollte?
    const b = log?.branch, dc = log?.decision, ex = auto.expect;
    const A = tx('Automatik: ', 'Auto: '), q = t => tx('„{t}“', '“{t}”', {t});
    if (ex && dc && dc.at >= ex.at - 500 && ex.label) {
        // Zwifts Entscheidung an der Kreuzung (Name der Abzweigung)
        autoNote(A + (dc.chosen === ex.label ? tx('Zwift hat {what} genommen.', 'Zwift took {what}.', {what: ex.what})
            : tx('Zwift hat {got} genommen statt {what}.', 'Zwift took {got} instead of {what}.', {got: q(dc.chosen), what: ex.what})));
        auto.expect = null;
    } else if (ex && !ex.ack && !ex.busy && b && b.at >= ex.at - 500 && ex.want) {
        autoNote(A + (b.dir === ex.want ? tx('Zwift hat {what} vorgemerkt.', 'Zwift queued {what}.', {what: ex.what})
            : tx('Zwift hat {got} vorgemerkt statt {want} – bitte selbst wählen.',
                'Zwift queued {got} instead of {want} – please choose yourself.', {got: q(word(b.dir)), want: q(word(ex.want))})));
        ex.ack = true;
        if (!ex.label) auto.expect = null;
    } else if (ex && Date.now() - ex.at > (ex.label ? 60000 : 8000)) {
        if (!ex.ack) autoNote(A + tx('Zwift hat keine Wahl gemeldet – bitte selbst prüfen.', 'Zwift reported no choice – please check yourself.'));
        auto.expect = null;
    }
    // armed: eingeschaltet, wartet aber gerade auf die Route (Einrasten, abseits ohne Weg) – die Karte zeigt das
    return {can, avail, onWay, on: auto.on && active, armed: auto.on && can && !active, note: auto.note && Date.now() - auto.noteAt < 12000 ? auto.note : null};
}

// Rad/Laufen, Sprache, Einheiten und Darstellung umschalten (Kontrollfenster). Beim Sportwechsel gelten andere
// Routen und Straßen: Navi-Wahl, Angebote und Automatik beginnen neu. Bei Sport, Sprache und Einheiten laden sich
// die Seiten danach selbst neu; die Darstellung wechselt die Karte ohne Neuladen.
function applySettings({sport, lang, units, theme, hud}) {
    let changed = false;
    if ((sport === 'ride' || sport === 'run') && sport !== settings.sport) {
        settings.sport = sport; sportChosen = true; RUN = sport === 'run'; setRunning(RUN);
        if (ride.newSport()) autoLog('Automatik aus: Sportart gewechselt');
        console.log(`Modus: ${RUN ? 'Laufen' : 'Rad'}`);
        changed = true;
    }
    if (LANGS.includes(lang) && lang !== settings.lang) { settings.lang = lang; setLang(lang); changed = true; }
    if (UNITS.includes(units) && units !== settings.units) { settings.units = units; changed = true; }
    if (THEMES.includes(theme) && theme !== settings.theme) { settings.theme = theme; changed = true; }
    if (hud && typeof hud === 'object') {
        const h = cleanHud({...settings.hud, ...hud});
        if (JSON.stringify(h) !== JSON.stringify(settings.hud)) { settings.hud = h; changed = true; }
    }
    if (changed) { saveSettings(); publish({...status}); }
    return changed;
}

// Was die Anzeige außer der Position braucht: Fortschritt nach Zwifts Zählung und wählbare Routen.
function navInfo(state, route, track, manual) {
    if (ride.startPending != null) {
        // Route während der Fahrt gewechselt: ab hier zählt die Distanz neu.
        ride.startDist = ride.startPending && state.distance > 50 ? state.distance : 0;
        ride.startPending = null;
    }
    const lastProg = ride.lastProg;
    let prog = null;
    const lr = log.route;
    if (!manual && route && lr && lr.hash === route.hash && lr.lapCm > 0 && state.distance != null) {
        // Lage auf der Runde nur, wenn die Zuordnung sicher auf der Runde liegt (nicht in der Anfahrt).
        const onLap = track && track.u != null && !track.offRoute && track.phase === 'lap';
        prog = progress({
            lapCm: lr.lapCm, leadinCm: lr.leadinCm || 0, L: route.lap.length, loop: route.loop,
            lapPos: onLap ? track.lapPos : null,
            ridden: Math.max(0, (state.distance - ride.startDist) * 100),
            checkpoint: state.routeCheckpointIndex || 0, completed: log.completed,
            lastLapDone: lastProg && lastProg.hash === route.hash && lastProg.lap === log.completed + 1 ? lastProg.lapDone : 0,
        });
        ride.lastProg = {hash: route.hash, lap: prog.lap, lapDone: prog.lapDone};
    }
    if (++ride.offerTick % 3 === 1) {
        // Lage auf der Runde nur, wenn sie sicher ist (abseits der Route wäre sie veraltet)
        const lapPos = track && track.u != null && !track.offRoute && track.u >= track.L0 ? track.lapPos : null;
        try { ride.offers = findOffers(db.byWorld.get(route?.world ?? lr?.world), state, route, lapPos); } catch { ride.offers = []; }
    }
    // Gang der virtuellen Schaltung: Die Zahl aus dem Log entspricht direkt Zwifts Anzeige.
    const gear = log.gear ? {gear: log.gear.rear, of: log.gears?.rear || null} : null;
    // Zurück zur Zwift-Route nur anbieten, solange man noch auf ihr unterwegs ist.
    // Nur, solange man seit der Wahl im Navi noch nie von Zwifts Route abgekommen ist: Viele Routen
    // teilen Straßen, sonst tauchte der Knopf auf jeder gemeinsamen Straße wieder auf. Hat Zwift seine
    // Route aufgegeben ("Leaving Route"), gibt es nichts mehr, wohin man zurückkehren könnte.
    let canReturn = false;
    if (manual && !ride.returnGone) {
        if (log.routeLeft) ride.returnGone = true;
        else if (passesHere(db.byHash.get(lr?.hash), state)) { canReturn = true; ride.returnMiss = 0; }
        else if (++ride.returnMiss >= 3) ride.returnGone = true; // drei Messungen nacheinander abseits (≈ 6 s)
    }
    // Abbiegehinweise: auf einer im Navi gewählten Route an jeder Kreuzung (Zwift folgt ihr nicht
    // selbst), auf jeder Route außerdem der Weg zurück, wenn man sie verlassen hat.
    let turnHint = null, ahead = null, way = null; // ahead: Höhenprofil des Wegs zur Route, wenn man nicht auf ihr fährt
    if (route && track && (manual || track.offRoute || track.transfer)) {
        try { ({hint: turnHint, profile: ahead, way} = guideFull(db.byWorld.get(route.world), route, state, track)); } catch (e) { console.warn('Abbiegehinweis:', e.message); }
        if (!(manual || track.offRoute)) turnHint = null; // auf Zwifts Verbindungsstück nur das Profil, wie bisher kein Hinweis
    }
    // Von Hand vorgemerkte Richtung laut Zwift-Log (bis zur Kreuzung, danach noch kurz das Ergebnis)
    const b = log.branch;
    const branch = b && Date.now() - b.at < (b.decided ? 8000 : 90000) ? {dir: b.dir, decided: b.decided || null, chosen: b.chosen || null} : null;
    // An der Kreuzung, für die gerade der Abbiegehinweis der gewählten Route gilt, nur dessen Pfeil
    // zeichnen: ein zweiter Pfeil für eine andere Route an derselben Stelle verwirrt nur.
    const offers = ride.offers;
    const shown = turnHint && turnHint.path && turnHint.in != null
        ? offers.map(o => o.path && o.turnIn != null && Math.abs(o.turnIn - turnHint.in) <= 60 ? {...o, path: null} : o)
        : offers;
    const autoState = autoSteer(state, route, track, manual, log.turnList(), way);
    return {prog, offers: shown, manual: !!manual, canReturn, gear, guide: turnHint, ahead, branch, auto: autoState};
}

function applyState(state, user) {
    // Bevorzugt die im Log gemeldete Route (das ist die lokal gewählte), sonst die aus der Position.
    // Eine in der Karte von Hand gewählte Route geht vor, bis Zwift eine neue Route meldet.
    const manual = ride.manualHash ? db.byHash.get(ride.manualHash) : null;
    // Im Climb Portal: der Anstieg selbst (Auffahrt, nach dem Umdrehen die Abfahrt), vor jeder anderen Route
    // Im Portal nie eine Route der Welt: deren Koordinaten passen nicht zum Portal-Raum (unbekannte Straße: keine Route)
    const inPortal = !!state.portal && state.roadId >= 10000;
    const portal = inPortal ? portalRoute(state.roadId, state.forward === false) : null;
    if (portal) {
        if (portal.mapM === undefined) portal.mapM = portalMapRot(portal.portalId); // Karte nach Norden (null: keine OSM-Karte)
        db.byHash.set(portal.hash, portal);
    }
    const route = inPortal ? portal : manual || db.byHash.get(log.route?.hash) || db.byHash.get(state.routeId) || null;
    if (!DEMO && state.routeId != null && starts.note(state.routeId, state) && ++startsLearned) console.log(`Startpunkt gelernt: ${db.byHash.get(state.routeId >>> 0)?.name || state.routeId}`);
    useRoute(route, !!manual);
    // Beim Nachspielen die aufgezeichnete Zeit, damit Wartezeiten (z. B. Einstieg mitten in der Route)
    // wie bei der echten Fahrt ablaufen
    const track = ride.tracker ? ride.tracker.update(state, replay?.now ?? Date.now()) : null;
    // Portal-Anstieg: nur Lage und Profil; keine Routenangebote, Abbiegehinweise oder Automatik
    const nav = inPortal ? {prog: null, offers: [], manual: false, canReturn: false, gear: log.gear ? {gear: log.gear.rear, of: log.gears?.rear || null} : null,
        guide: null, ahead: null, branch: null, auto: null} : navInfo(state, route, track, manual);
    const sample = sampleFromState(state, Date.now());
    if (sample) { history.push(sample); if (history.length > 4000) history.splice(0, 1000); }
    // Mitschrift der eigenen Fahrt für die Fehlersuche (nur lokal, data/fahrt.jsonl bzw. data/lauf.jsonl).
    try {
        fs.mkdirSync(DATA, {recursive: true});
        // Für die Datenseite: FTP/Gewicht, Gang (hinten, wie im HUD), Kennung und Version der eigenen Route,
        // Wertungen seit der letzten Zeile, Kennzeichen fürs Nachspielen (zählt nicht als Fahrt)
        const entry = route?.own ? own.get(route.ownId) : null;
        const extra = {athlete: rideAthlete(), gear: log?.gear?.rear ?? null,
            ...(entry ? {ownId: entry.id, ownVersion: routeVersion(entry.waypoints)} : {}),
            ...(segPending.length ? {seg: segPending.splice(0)} : {}),
            ...(replay ? {replay: true} : {})};
        fs.appendFileSync(path.join(DATA,RUN ? 'lauf.jsonl' : 'fahrt.jsonl'), JSON.stringify({t: Date.now(), ms: fetchMs, route: route?.name, state, track, prog: nav.prog, offers: nav.offers.map(o => o.name),
            auto: nav.auto ? {on: nav.auto.on, avail: nav.auto.avail} : null, zt: log?.turnList() ?? null, ...extra}) + '\n');
    } catch { /* Mitschrift ist optional */ }
    // Alter der Messung in ms: Die Anzeige rechnet damit bis "jetzt" weiter. Unabhängig von der
    // Uhr dieses PCs geschätzt (siehe dataage.mjs); rawAge bleibt zur Fehlersuche im Status.
    const now = Date.now();
    const rawAge = state.measuredAt ? now - state.measuredAt : null;
    const age = Math.round(dataAge.age(rawAge, now, state.measuredAt));
    publish({
        auth: true, user, riding: true, age, rawAge, ...nav,
        route: routeMeta(route),
        world: route?.world ?? log.route?.world ?? COURSE_TO_WORLD[state.courseId] ?? null,
        track,
        speed: state.speed, power: state.power, heartrate: state.heartrate, cadence: state.cadence, draft: state.draft, athlete,
        distance: state.distance, climbing: state.climbing, avg: averages(state),
        pos: {x: state.x, z: state.z},
    });
}

// --- Demo: simulierte Fahrt, damit man die Anzeige ohne Zwift ansehen kann ---
let demoT = 0;
function demoTick() {
    // Im Navi gewählte Route (auch eine eigene) wird vorgeführt, sonst die Demo-Route
    const route = (ride.manualHash && db.byHash.get(ride.manualHash)) || db.byHash.get(DEMO_HASH) || [...db.byHash.values()][0];
    if (ride.tracker && ride.tracker.route.hash !== route.hash) ride.demoU = 0;
    useRoute(route);
    const tracker = ride.tracker, L0 = tracker.L0, L = tracker.L;
    let demoU = ride.demoU;
    const kmh = RUN ? 11 + 1.5 * Math.sin(Date.now() / 9000) : 34 + 6 * Math.sin(Date.now() / 9000);
    demoU = ride.demoU += kmh / 3.6 * 100 * (POLL_MS / 1000) * DEMO_SPEEDUP;
    demoT += POLL_MS / 1000 * DEMO_SPEEDUP; // Fahrtzeit im Zeitraffer, passend zur Strecke
    const inLead = demoU < L0;
    const tr = inLead ? route.leadin : route.lap;
    const dist = inLead ? demoU : (demoU - L0) % L;
    const p = pointAt(tr, dist);
    const j = Math.min(p.i + 1, tr.t.length - 1);
    const f = (dist - tr.d[p.i]) / ((tr.d[j] - tr.d[p.i]) || 1);
    let tb = tr.t[j];
    if (tb - tr.t[p.i] > 0.5) tb -= 1; else if (tr.t[p.i] - tb > 0.5) tb += 1;
    const t = tr.t[p.i] + f * (tb - tr.t[p.i]);
    const state = {roadId: tr.road[p.i], roadTime: ((t % 1) + 1) % 1, forward: route.own ? tr.fwd[p.i] : undefined, x: p.x, z: p.z, speed: kmh * DEMO_SPEEDUP,
        power: Math.round(180 + 40 * Math.sin(Date.now() / 5000)), heartrate: Math.round(138 + 8 * Math.sin(Date.now() / 11000)),
        distance: Math.round(demoU / 100), time: Math.round(demoT), climbing: Math.round(demoU / 100 * 0.006), // Demo: 6 Höhenmeter je km
        cadence: RUN ? null : Math.round(86 + 6 * Math.sin(Date.now() / 6000)), draft: Math.max(0, Math.round(60 * Math.sin(Date.now() / 8000)))};
    const track = tracker.update(state);
    if (++ride.offerTick % 3 === 1) ride.offers = findOffers(db.byWorld.get(route.world), state, route, track.u >= track.L0 ? track.lapPos : null);
    const offers = ride.offers;
    let demoGuide = null, demoAhead = null;
    try { ({hint: demoGuide, profile: demoAhead} = guideFull(db.byWorld.get(route.world), route, state, track)); } catch { /* nur Vorführung */ }
    // Automatik vorführen: Zwifts Abbiegefenster aus der Kreuzungstabelle nachgebildet, ohne Tastendruck
    let demoAuto = null;
    try { demoAuto = autoSteer(state, route, track, route, simulatedTurns(worldRoads(route.world), state)); } catch { /* nur Vorführung */ }
    publish({auth: true, user: 'Demo', riding: true, route: routeMeta(route), world: route.world, track, offers, guide: demoGuide, ahead: demoAhead, auto: demoAuto, gear: {gear: 9 + Math.round(3 * Math.sin(Date.now() / 7000)), of: 24},
        speed: kmh, simSpeed: kmh * DEMO_SPEEDUP, power: state.power, heartrate: state.heartrate, cadence: state.cadence, draft: state.draft,
        athlete: {weight: 75, ftp: 250}, distance: state.distance, climbing: state.climbing, pos: {x: p.x, z: p.z},
        avg: averages(state)});
}

// Ohne Fahrt (nicht in der Welt): die im Navi gewählte Route (z. B. aus dem Planer) zeigen, sonst Zwifts letzte
const idleRoute = () => (ride.manualHash && db.byHash.get(ride.manualHash)) || db.byHash.get(log.route?.hash) || null;
// Wahl im Navi ohne laufende Fahrt gleich anzeigen, nicht erst bei der nächsten Abfrage
function publishIdleRoute() {
    if (DEMO || status.riding || !status.auth) return;
    publish({...status, route: routeMeta(idleRoute())});
}

// Eine Positionsmeldung verarbeiten (null = Zwift meldet „nicht in der Welt“)
function handleState(state, user) {
    if (!state) {
        const r = ride.away(status.riding);
        if (r === 'bridged') {
            if (ride.absent === 1) console.warn('Zwift meldet kurz „nicht in der Welt“ – überbrückt, Route und Fortschritt bleiben.');
            publish({...status});
            return;
        }
        if (r === 'ended') console.log('Nicht mehr in der Zwift-Welt: Fahrt beendet.');
        publish({auth: true, user, riding: false, route: routeMeta(idleRoute())});
        return;
    }
    const gaps = ride.present();
    if (gaps) console.log(`Wieder in der Welt nach ${gaps} Aussetzer${gaps > 1 ? 'n' : ''} – weiter wie bisher.`);
    applyState(state, user);
}

// Nachspielen (Tests): n Zeilen der Mitschrift verarbeiten, wie sonst je eine Abfrage bei Zwift
async function replaySteps(n) {
    for (let i = 0; i < n && replay.pos < replay.rows.length; i++) {
        if (autoPress) await autoPress; // in echt dauern Tastendrücke kürzer als der Abstand der Abfragen
        const row = replay.rows[replay.pos++];
        if (row.t) replay.now = row.t;
        if (row.logLine != null) { log._line(row.logLine); continue; }
        // Zwifts Abbiegefenster zur Zeit der Messung, wie es damals im Log stand
        if (Array.isArray(row.zt)) {
            log.turns = Object.fromEntries(row.zt.map(k => [k, true]));
            if (!row.zt.length) steer.sel = null; // Fenster zu: nächstes beginnt mit Zwifts eigener Auswahl
        }
        handleState(row.state ?? null, 'Nachspielen');
    }
    return {pos: replay.pos, total: replay.rows.length};
}

async function liveTick() {
    if (!api.loggedIn) { publish({auth: false, riding: false, route: null}); return; }
    refreshRouteMenu(); // läuft nebenher, höchstens einmal am Tag
    try {
        const me = await api.getProfile();
        const user = `${me.firstName || ''} ${me.lastName || ''}`.trim();
        athlete = {weight: me.weight ?? null, ftp: me.ftp ?? null};
        const t0 = Date.now();
        const state = await api.getMyState();
        fetchMs = Date.now() - t0;
        errorCount = 0;
        // Abfragen im festen Takt: Die Dauer der Abfrage selbst wird vom Abstand abgezogen.
        pollDelay = Math.max(100, POLL_MS - fetchMs);
        handleState(state, user);
    } catch (e) {
        // Zwift bremst (HTTP 429): kurz warten, dann im normalen Takt weiter.
        pollDelay = e.status === 429 ? 5000 : POLL_MS;
        errorCount++;
        console.warn(`${new Date().toLocaleTimeString('de-DE')} Abfrage fehlgeschlagen (${e.status || 'Netz'}): ${e.message}`);
        // Einzelne Aussetzer überbrückt die Anzeige selbst; erst ab dem dritten in Folge melden.
        publish({...status, auth: api.loggedIn, error: errorCount >= 3 ? e.message : undefined});
    }
}

async function loop() {
    try { if (DEMO) demoTick(); else await liveTick(); } catch (e) { console.error('Fehler im Abfragezyklus:', e.message); }
    setTimeout(loop, pollDelay);
}

// --- HTTP ---
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json; charset=utf-8'};
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const sendJSON = (res, code, obj) => { res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(obj)); };
const ints = arr => arr.map(Math.round);
const trackOut = t => t && {x: ints(t.x), z: ints(t.z), y: ints(t.y), d: ints(t.d)};

// Schutz vor fremden Webseiten: Eine im Browser geöffnete fremde Seite könnte sonst Befehle an das
// Navi schicken (Tasten in Zwift drücken, Routen löschen, beenden), auch über localhost am Zwift-PC.
// - Host muss eine IP-Adresse, localhost oder der Name dieses PCs sein (gegen DNS-Rebinding).
// - Befehle (alles außer GET) nur als JSON und nur von der eigenen Seite (Origin = Host). Fremde
//   Seiten können JSON nicht ohne Rückfrage des Browsers (CORS) senden, und die beantwortet das Navi nicht.
const PC_NAME = os.hostname().toLowerCase();
function foreignRequest(req) {
    const hostHdr = req.headers.host || '';
    const host = hostHdr.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
    const okHost = host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')
        || host === PC_NAME || host === PC_NAME + '.local' || host === PC_NAME + '.fritz.box';
    if (!okHost) return 'Host';
    if (req.method === 'GET' || req.method === 'HEAD') return null;
    const origin = req.headers.origin;
    if (origin) { try { if (new URL(origin).host !== hostHdr) return 'Origin'; } catch { return 'Origin'; } }
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return 'Content-Type';
    return null;
}
let foreignWarned = 0;

// Kopplung: Befehle aus dem Heimnetz nur von gekoppelten Geräten (src/pairing.mjs). Am Zwift-PC selbst
// (localhost oder eine eigene Adresse dieses PCs) braucht es keine. Reines Rechnen im Planer und das
// Koppeln selbst gehen ohne.
const pairing = new Pairing(DATA);
const PAIR_FREE = new Set(['/api/koppeln', '/api/plan/snap', '/api/plan/route']);
// Nur für Tests: Mit ZK_TEST_REMOTE=1 zählt eine Anfrage als fremdes Gerät, wenn sie die Kopfzeile
// x-zk-test-remote trägt (test/kopplung.mjs) oder an 127.0.0.1 geht (im Browser: localhost = Zwift-PC).
const TEST_REMOTE = process.env.ZK_TEST_REMOTE === '1';
const onThisPc = req => !(TEST_REMOTE && (req.headers['x-zk-test-remote'] || /^127\.0\.0\.1(:|$)/.test(req.headers.host || '')))
    && (isLocal(req) || lanIps.includes(String(req.socket.remoteAddress || '').replace(/^::ffff:/, '')));
const trusted = req => onThisPc(req) || pairing.check(req.headers['x-zidekick-key']);

function readBody(req, limit = 10000) {
    return new Promise((resolve, reject) => {
        let data = '';
        req.on('data', c => { data += c; if (data.length > limit) req.destroy(); });
        req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
        req.on('error', reject);
    });
}

// Seiten in der eingestellten Sprache und Sportart: Die Seite selbst übersetzt ihre Texte anhand von
// <html lang> und data-sport (data-theme: Darstellung der Karte, schon beim ersten Zeichnen); hier nur Titel und App-Name, die schon vor dem Skript sichtbar sind.
// App-Name: ZIDEKICK (Rad), ZIDEKICK Run (Laufen, eigener Port und eigenes App-Symbol)
function appName(short) {
    const n = RUN ? 'ZIDEKICK Run' : 'ZIDEKICK';
    return short ? n : `${n} – ${RUN ? 'Run' : 'Bike'} Computer for Zwift`;
}
function localize(file) {
    const text = fs.readFileSync(file, 'utf8');
    if (file.endsWith('.webmanifest')) {
        const m = JSON.parse(text);
        m.name = appName(); m.short_name = appName(true); m.lang = getLang();
        m.description = RUN ? tx('Laufcomputer für Zwift: Karte, Route, Werte, gelaufene und offene Strecke.', 'Run computer for Zwift: map, route, live data, run and remaining distance.')
            : tx('Fahrradcomputer für Zwift: Karte, Route, Werte, gefahrene und offene Strecke.', 'Bike computer for Zwift: map, route, live data, ridden and remaining distance.');
        return JSON.stringify(m, null, 2);
    }
    // Wörterbuch der gewählten Sprache (außer Deutsch/Englisch) gleich mitgeben, vor allen Skripten der Seite
    const d = dict(), i18n = Object.keys(d).length ? `<script>window.ZK_DICT=${JSON.stringify(d).replace(/</g, '\\u003c')};</script>` : '';
    // ohne „>“ ersetzt, damit weitere Angaben im Tag (class="karte") stehen bleiben
    return text.replace('<html lang="de"', `<html lang="${getLang()}" data-sport="${settings.sport}" data-units="${settings.units}" data-theme="${settings.theme}"`)
        .replace('<head>', '<head>' + i18n)
        .replaceAll('>ZIDEKICK</', `>${appName(true)}</`);
}

const handler = async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
        if (p.startsWith('/api/')) {
            const why = foreignRequest(req);
            if (why) {
                if (Date.now() - foreignWarned > 60000) { foreignWarned = Date.now(); console.warn(`Fremde Anfrage abgewiesen (${why}): ${req.method} ${p} von ${req.headers.origin || req.headers.host || '?'}`); }
                return sendJSON(res, 403, {error: tx('Anfrage abgewiesen: nur von ZIDEKICK selbst.', 'Request refused: only from ZIDEKICK itself.')});
            }
            if (req.method !== 'GET' && req.method !== 'HEAD' && !PAIR_FREE.has(p) && !trusted(req)) {
                const msg = tx('Dieses Gerät ist nicht gekoppelt. Im Menü „Gerät koppeln“ wählen und den Code aus der Steuerung am Zwift-PC eingeben oder den QR-Code dort scannen.',
                    'This device is not paired. Choose “Pair device” in the menu and enter the code from the control page on the Zwift PC, or scan the QR code there.');
                return sendJSON(res, 403, {ok: false, error: msg, reason: msg, pair: true});
            }
        }
        if (p === '/api/koppeln' && req.method === 'POST') {
            const r = pairing.pair((await readBody(req)).code, req.headers['user-agent']);
            if (r.key) console.log(`Gerät gekoppelt: ${pairing.list().at(-1).name}`);
            return sendJSON(res, r.key ? 200 : 403, r.key ? {ok: true, key: r.key} : {ok: false, error: r.error});
        }
        if (p === '/api/kopplung' || p === '/api/kopplung/entfernen') {
            if (!onThisPc(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            if (req.method === 'POST') {
                const n = pairing.remove(String((await readBody(req)).id ?? ''));
                if (n) console.log(`Kopplung aufgehoben: ${n} Gerät(e).`);
                return sendJSON(res, 200, {ok: true, removed: n, devices: pairing.list()});
            }
            return sendJSON(res, 200, {...pairing.code(), devices: pairing.list()});
        }
        if (p === '/api/events') {
            res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive'});
            res.write(`data: ${JSON.stringify(status)}\n\n`);
            clients.add(res);
            req.on('close', () => clients.delete(res));
            return;
        }
        if (p === '/api/nachspielen' && req.method === 'POST' && replay) {
            // {n}: so viele Zeilen nachspielen; {logLine}: nur eine Zeile aus Zwifts Log einspeisen
            // {dropKeys}: so viele der nächsten Tasten schluckt Zwift ohne Wirkung (am 23.11.2026 beobachtet)
            // {preselect}: Stelle (0 = links), an der Zwifts Auswahl in den nächsten Fenstern beginnt; null = wie sonst
            // {rows}: weitere Zeilen hinten anhängen (künstliche Messungen in Tests)
            const {n = 1, logLine, dropKeys, preselect, rows} = await readBody(req);
            if (Array.isArray(rows)) { replay.rows.push(...rows); return sendJSON(res, 200, {ok: true, total: replay.rows.length}); }
            if (dropKeys != null) { steer.drop = +dropKeys || 0; return sendJSON(res, 200, {ok: true, drop: steer.drop}); }
            if (preselect !== undefined) { steer.pre = preselect == null ? null : +preselect; return sendJSON(res, 200, {ok: true, preselect: steer.pre}); }
            if (logLine != null) log._line(String(logLine));
            const r = logLine != null ? {pos: replay.pos, total: replay.rows.length} : await replaySteps(Math.max(1, +n || 1));
            if (autoPress) await autoPress;
            return sendJSON(res, 200, {...r, status, sent: steer.sent, manual: ride.manualHash});
        }
        // Lebenszeichen; die Prüfung, ob das Gerät dem Zertifikat vertraut, läuft über PROBE_PORT
        if (p === '/api/ping') {
            res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*'});
            return res.end(JSON.stringify({ok: true, app: 'zidekick', kind: PORT_KIND}));
        }
        // Zertifikat zum Installieren auf Handy/Tablet (nur das Zertifikat, nie der Schlüssel)
        if (p === '/zertifikat.crt' || p === '/certificate.crt') {
            if (!certPem) { res.writeHead(404); return res.end('Kein Zertifikat'); }
            res.writeHead(200, {'Content-Type': 'application/x-x509-ca-cert', 'Cache-Control': 'no-store',
                'Content-Disposition': 'attachment; filename="ZIDEKICK.crt"'});
            return res.end(certDer(certPem));
        }
        if (p === '/api/status') return sendJSON(res, 200, {...status, local: isLocal(req), paired: trusted(req), pollMs: pollDelay, httpsPort: httpsOn ? HTTPS_PORT : null, probePort: httpsOn && probeOn ? PROBE_PORT : null,
            port: PORT, lan: lanIps, readOnly: !steer, demo: DEMO, background: BACKGROUND, zwift: {data: !!zwift.data && db.byHash.size > 0, install: !!zwift.install}});
        // Datenseite: Routenliste mit Gesamtwerten; der erste Abruf vor dem ersten Lauf stößt die Archivierung an
        if (p === '/api/daten' && req.method === 'GET') {
            if (prefillOlderRides()) archive.rebuild = true;
            if (!archive.ran || archive.rebuild) requestArchive();
            return sendJSON(res, 200, {...archiveOverview(), olderRides: olderRides(), ...archiveState(archive, ARCHIVE_ON)});
        }
        if (p === '/api/daten/uebersicht' && req.method === 'GET') return sendJSON(res, 200, archiveRides());
        if (p === '/api/daten/route' && req.method === 'GET') {
            const r = archiveRoute(url.searchParams.get('key'));
            return r ? sendJSON(res, 200, r) : sendJSON(res, 404, {error: tx('Route unbekannt', 'Unknown route')});
        }
        // FTP und Gewicht für ältere Fahrten: speichern, Archiv im Hintergrund neu aufbauen
        if (p === '/api/daten/aeltere' && req.method === 'POST') {
            const body = await readBody(req);
            const ftp = olderValue(body?.ftp, 50, 1000, 0), kg = olderValue(body?.kg, 30, 200, 1);
            if (ftp === undefined || kg === undefined) return sendJSON(res, 400, {error: tx('FTP zwischen 50 und 1000\u00a0W, Gewicht zwischen 30 und 200\u00a0kg angeben.', 'Enter an FTP between 50 and 1000\u00a0W and a weight between 30 and 200\u00a0kg.')});
            const old = olderRides();
            if (old.ftp !== ftp || old.kg !== kg || !settings.olderRides) {
                settings.olderRides = {ftp, kg};
                saveSettings();
                archive.rebuild = true;
                requestArchive();
            }
            return sendJSON(res, 200, {ok: true});
        }
        let m;
        if ((m = p.match(/^\/api\/route\/(\d+)$/))) {
            const r = db.byHash.get(+m[1]);
            if (!r) return sendJSON(res, 404, {error: 'Route unbekannt'});
            return sendJSON(res, 200, {...routeMeta(r), distance: r.distance, ascent: r.ascent, leadin: trackOut(r.leadin), lap: trackOut(r.lap), segments: r.segments, leadinSegments: r.leadinSegments});
        }
        if ((m = p.match(/^\/api\/network\/(\d+)$/))) {
            // Straßennetz der Welt, aus allen Routen der Welt zusammengesetzt (einmal berechnet).
            const w = +m[1];
            if (w >= 10000) return sendJSON(res, 200, {world: w, lines: [], bridges: [], ...portalNetwork(w)}); // Climb Portal: OSM-Straßen
            const nk = w + settings.sport; // Rad- und Laufnetz unterscheiden sich
            if (!networks.has(nk)) {
                const routes = db.byWorld.get(w) || [];
                networks.set(nk, buildNetwork(routes, buildLayer(w, routes).land, worldRoads(w)));
            }
            return sendJSON(res, 200, {world: w, ...networks.get(nk)});
        }
        if (p === '/api/login' && req.method === 'POST') {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Anmeldung nur direkt am Zwift-PC (http://localhost) möglich.', 'Sign-in only directly on the Zwift PC (http://localhost).')});
            const {username, password} = await readBody(req);
            if (!username || !password) return sendJSON(res, 400, {error: tx('E-Mail und Passwort angeben.', 'Enter e-mail and password.')});
            try {
                const me = await api.login(username, password);
                console.log('Am Zwift-Konto angemeldet.'); // ohne Namen: Das Protokoll geht in Fehlerberichte
                return sendJSON(res, 200, {ok: true, user: `${me.firstName || ''} ${me.lastName || ''}`.trim()});
            } catch (e) {
                console.warn(`Anmeldung fehlgeschlagen: ${e.message}`);
                return sendJSON(res, 401, {error: e.message});
            }
        }
        if ((m = p.match(/^\/api\/terrain\/(\d+)$/))) {
            const w = +m[1];
            if (w >= 10000) return sendJSON(res, 200, portalTerrain(w) || {}); // Climb Portal: Landraster aus OSM
            if (!terrains.has(w)) {
                const routes = db.byWorld.get(w) || [];
                terrains.set(w, buildTerrain(routes, buildLayer(w, routes)));
            }
            return sendJSON(res, 200, terrains.get(w) || {});
        }
        if ((m = p.match(/^\/api\/land\/(\d+)$/))) {
            // Feines Landraster: ein Byte je Zelle, schon gzip-gepackt; der Browser entpackt selbst.
            if (+m[1] >= 10000) { // Climb Portal: Landraster aus OSM
                const gz = portalLand(+m[1]);
                if (!gz) return sendJSON(res, 404, {error: 'Kein Landraster'});
                res.writeHead(200, {'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': 'max-age=3600'});
                return res.end(gz);
            }
            const land = buildLayer(+m[1], db.byWorld.get(+m[1]) || []).land;
            if (!land || !land.path) return sendJSON(res, 404, {error: 'Kein Landraster'});
            res.writeHead(200, {'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip', 'Cache-Control': 'max-age=3600'});
            return res.end(fs.readFileSync(land.path));
        }
        if (p === '/api/steer' && req.method === 'POST') {
            if (!steer) return sendJSON(res, 403, {ok: false, reason: tx('Abbiegen per Tipp ist abgeschaltet.', 'Tap-to-turn is switched off.')});
            const {dir, learn, forget, auto: autoOn} = await readBody(req);
            if (typeof autoOn === 'boolean') {
                ride.setAuto(autoOn);
                autoNote(autoOn ? tx('Automatik an: ZIDEKICK wählt an jeder Kreuzung die Richtung der Route.', 'Auto on: ZIDEKICK picks the route’s direction at every junction.')
                    : tx('Automatik aus.', 'Auto off.'));
                return sendJSON(res, 200, {ok: true, on: auto.on});
            }
            if (learn) return sendJSON(res, 200, await steer.learnArrow());
            if (forget) return sendJSON(res, 200, steer.forgetArrow());
            // ← / → nur im Abbiegefenster senden, sonst blättert Zwift damit in seiner Aktionsleiste
            if ((dir === 'left' || dir === 'right') && !DEMO && log && !turnWindow().length) {
                return sendJSON(res, 200, {ok: false, reason: tx('Zwift bietet die Abzweigung noch nicht an. Kurz vor der Kreuzung noch einmal tippen.',
                    'Zwift isn’t offering the turn yet. Tap again just before the junction.')});
            }
            if ((dir === 'left' || dir === 'right') && !DEMO && log) {
                const r = await pressTurn(dir, 'tipp');
                if (r.ok && !r.confirmed) return sendJSON(res, 200, {ok: false, reason: tx('Zwift hat die Taste nicht angenommen. Bitte noch einmal tippen.', 'Zwift didn’t accept the key. Please tap again.')});
                return sendJSON(res, 200, r);
            }
            return sendJSON(res, 200, await steer.send(dir, {requestPermission: true}));
        }
        if (p === '/api/select' && req.method === 'POST') {
            // Nur die Anzeige wechselt die Route; an Zwift wird nichts gesendet.
            const {hash, own: ownId} = await readBody(req);
            if (ownId != null) {
                // Eigene Route aus dem Planer
                const r = ownRoute(String(ownId));
                if (r.error) return sendJSON(res, 400, {error: r.error});
                // Schon gewählt (z. B. nochmal „Im Navi fahren“ im Planer): Fortschritt und Runden behalten
                if (!ride.select(r.hash, {newTrack: true})) return sendJSON(res, 200, {ok: true, hash: r.hash, world: r.world, already: true});
                publishIdleRoute();
                return sendJSON(res, 200, {ok: true, hash: r.hash, world: r.world});
            }
            if (hash != null && !db.byHash.has(+hash)) return sendJSON(res, 404, {error: 'Route unbekannt'});
            const prev = ride.manualHash;
            if (prev != null && isOwnHash(prev) && prev !== +hash) db.byHash.delete(prev);
            ride.select(hash == null ? null : +hash);
            publishIdleRoute();
            return sendJSON(res, 200, {ok: true});
        }
        // Protokoll und Beenden: nur direkt am Zwift-PC (Steuerung)
        if (p === '/api/log') {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            const since = +(new URL(req.url, 'http://x').searchParams.get('since')) || 0;
            return sendJSON(res, 200, {lines: logBook.lines(since), file: logBook.file});
        }
        if (p === '/api/quit' && req.method === 'POST') {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            console.log('ZIDEKICK beendet (Steuerung).');
            sendJSON(res, 200, {ok: true});
            setTimeout(() => process.exit(0), 300);
            return;
        }
        // Zwift-Ordner: anzeigen, angeben (geprüft und gespeichert), unter Windows im Auswahlfenster wählen
        if (p === '/api/zwift-ordner') {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            if (req.method !== 'POST') return sendJSON(res, 200, zwiftInfo());
            const r = useZwiftFolder((await readBody(req)).dir);
            return sendJSON(res, r.ok ? 200 : 400, {...r, ...zwiftInfo()});
        }
        if (p === '/api/zwift-ordner/waehlen' && req.method === 'POST') {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            return sendJSON(res, 200, {dir: await pickFolder()});
        }
        // Port: anzeigen und für den nächsten Start festlegen (null: wieder der Standard). Gilt ab dem Neustart;
        // Lesezeichen und Kopplungen auf Handy und Tablet hängen am Port (siehe portwahl.mjs).
        if (p === '/api/port') {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            const info = () => ({port: PORT, default: DEFAULT_PORTS[PORT_KIND], next: portChoice.explicit ? PORT : (readSavedPort(DATA, PORT_KIND) ?? DEFAULT_PORTS[PORT_KIND]), explicit: portChoice.explicit, min: PORT_MIN, max: PORT_MAX});
            if (req.method !== 'POST') return sendJSON(res, 200, info());
            if (DEMO) return sendJSON(res, 400, {error: tx('Im Demo-Modus nicht möglich.', 'Not possible in demo mode.')});
            const want = (await readBody(req)).port;
            const port = want == null || want === '' ? null : +want;
            if (port != null && !validPort(port)) return sendJSON(res, 400, {error: tx('Bitte eine Zahl von {min} bis {max} angeben.', 'Please enter a number from {min} to {max}.', {min: PORT_MIN, max: PORT_MAX})});
            const other = Object.entries(DEFAULT_PORTS).find(([k, v]) => k !== PORT_KIND && v === port);
            if (other) return sendJSON(res, 400, {error: tx('Port {port} ist für den Laufmodus reserviert.', 'Port {port} is reserved for running mode.', {port})});
            try { savePort(DATA, PORT_KIND, port == null || port === DEFAULT_PORTS[PORT_KIND] ? null : port); }
            catch (e) { return sendJSON(res, 500, {error: e.message}); }
            console.log(`Port für den nächsten Start: ${port ?? DEFAULT_PORTS[PORT_KIND]} (Steuerung).`);
            return sendJSON(res, 200, {ok: true, ...info()});
        }
        // Eigene Daten: Speicherort anzeigen, im Dateimanager öffnen, Daten einer älteren Version nachreichen
        if (p.startsWith('/api/datenordner')) {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            if (p === '/api/datenordner' && req.method === 'GET') return sendJSON(res, 200, {dir: DATA, adopted: adoptedFrom(DATA), platform: process.platform});
            if (p === '/api/datenordner/oeffnen' && req.method === 'POST') {
                const [cmd, a] = openCommand(DATA);
                const ok = await new Promise(done => {
                    const c = spawn(cmd, a, {detached: true, stdio: 'ignore'});
                    c.on('error', () => done(false)); c.on('spawn', () => { c.unref(); done(true); });
                });
                return sendJSON(res, ok ? 200 : 500, {ok});
            }
            if (p === '/api/datenordner/waehlen' && req.method === 'POST') return sendJSON(res, 200, {dir: await pickFolder('ZIDEKICK')});
            if (p === '/api/datenordner/uebernehmen' && req.method === 'POST' && !DEMO) {
                const r = adoptFolder((await readBody(req)).dir);
                return sendJSON(res, r.ok ? 200 : 400, r);
            }
        }
        if (p === '/api/logout' && req.method === 'POST') {
            if (!isLocal(req)) return sendJSON(res, 403, {error: tx('Nur am Zwift-PC möglich.', 'Only possible on the Zwift PC.')});
            api.logout();
            console.log('Vom Zwift-Konto abgemeldet (Steuerung).');
            return sendJSON(res, 200, {ok: true});
        }
        // --- Routenplaner (/planer): nur Rechnen und Speichern im Navi, an Zwift geht nichts ---
        if (p === '/api/plan/worlds') {
            const list = [];
            for (const [w, name] of Object.entries(WORLD_NAMES)) {
                const routes = db.byWorld.get(+w) || [];
                const n = routes.filter(r => forSport(r) && !r.eventOnly).length;
                if (n) list.push({world: +w, name, routes: n});
            }
            return sendJSON(res, 200, {worlds: list, sport: settings.sport, current: ride.tracker?.route?.world ?? log.route?.world ?? null});
        }
        if ((m = p.match(/^\/api\/plan\/starts\/(\d+)$/))) {
            const routes = db.byWorld.get(+m[1]) || [];
            return sendJSON(res, 200, {starts: zwiftStarts(routes), segments: worldSegments(routes)});
        }
        if (p === '/api/plan/snap' && req.method === 'POST') {
            const {world, x, z} = await readBody(req);
            const routes = db.byWorld.get(+world);
            if (!routes) return sendJSON(res, 404, {error: tx('Welt unbekannt', 'Unknown world')});
            return sendJSON(res, 200, {point: snap(routes, +x, +z)});
        }
        if (p === '/api/plan/route' && req.method === 'POST') {
            const {world, waypoints, loop} = await readBody(req);
            const routes = db.byWorld.get(+world);
            if (!routes || !Array.isArray(waypoints)) return sendJSON(res, 400, {error: tx('Welt oder Wegpunkte fehlen', 'World or waypoints missing')});
            const plan = planRoute(routes, waypoints, {loop: !!loop});
            const starts = plan.error ? [] : startSuggestions(routes, waypoints[0], plan.startFwd);
            const {track: _, ...shown} = plan; // Straßenstellen braucht nur das Navi
            // Wertungen auf dem geplanten Weg (für das Höhenprofil des Planers)
            let segments = [];
            if (!plan.error && routes.findSegments) {
                try { segments = routes.findSegments({x: plan.x, y: plan.y, z: plan.z, d: plan.d, road: plan.track.road, t: plan.track.t, fwd: plan.track.fwd, seg: plan.track.seg, length: plan.distance}); }
                catch (e) { console.warn('Wertungen im Plan:', e.message); }
            }
            return sendJSON(res, 200, {...shown, starts, segments});
        }
        if (p === '/api/own' && req.method === 'GET') {
            return sendJSON(res, 200, {routes: own.list.map(({waypoints, ...meta}) => ({...meta, points: waypoints.length, hash: ownHash(meta.id),
                active: ride.manualHash === ownHash(meta.id), start: ownStart({...meta, waypoints})}))});
        }
        if (p === '/api/own' && req.method === 'POST') {
            const {id, name, world, waypoints, loop} = await readBody(req);
            const routes = db.byWorld.get(+world);
            if (!routes || !Array.isArray(waypoints) || waypoints.length < 2) return sendJSON(res, 400, {error: tx('Mindestens zwei Wegpunkte nötig', 'At least two waypoints needed')});
            const plan = planRoute(routes, waypoints, {loop: !!loop});
            if (plan.error) return sendJSON(res, 400, {error: plan.error});
            const wps = waypoints.map(w => ({road: +w.road, rt: +w.rt, x: Math.round(+w.x || 0), z: Math.round(+w.z || 0)}));
            const entry = own.upsert({id: id && own.get(id) ? id : randomUUID().slice(0, 8), name: String(name || '').slice(0, 80) || tx('Eigene Route', 'Own route'),
                world: +world, sport: settings.sport, loop: !!loop, distance: plan.distance, ascent: plan.ascent, saved: new Date().toISOString(), waypoints: wps});
            refreshOwn(entry.id);
            return sendJSON(res, 200, {ok: true, id: entry.id});
        }
        if (p === '/api/own/import' && req.method === 'POST') {
            // Fremde Routendatei: streng prüfen, Länge und Höhenmeter neu rechnen. save: false nur Vorschau.
            let body;
            try { body = await readBody(req, MAX_FILE_BYTES + 1000); }
            catch { return sendJSON(res, 400, {error: tx('Die Datei ist kein gültiges JSON.', 'The file is not valid JSON.')}); }
            const worlds = Object.fromEntries([...db.byWorld.keys()].map(w => [w, WORLD_NAMES[w] ?? String(w)]));
            const r = parseRouteFile(body.route, {worlds, hasRoad: (w, road) => hasRoad(db.byWorld.get(w), road)});
            if (r.error) return sendJSON(res, 400, {error: r.error});
            const plan = planRoute(db.byWorld.get(r.route.world), r.route.waypoints, {loop: r.route.loop});
            if (plan.error) return sendJSON(res, 400, {error: tx('Die Route lässt sich nicht nachfahren: {e}.', 'The route cannot be followed: {e}.', {e: plan.error})});
            const name = uniqueName(r.route.name, own.list.map(q => q.name));
            const info = {name, world: r.route.world, worldName: worlds[r.route.world], sport: r.route.sport, loop: r.route.loop,
                distance: plan.distance, ascent: plan.ascent, points: r.route.waypoints.length};
            if (!body.save) return sendJSON(res, 200, {ok: true, preview: info});
            let id;
            do id = randomUUID().slice(0, 8); while (own.get(id));
            own.upsert({id, name, world: r.route.world, sport: r.route.sport, loop: r.route.loop, distance: plan.distance, ascent: plan.ascent,
                saved: new Date().toISOString(), waypoints: r.route.waypoints});
            return sendJSON(res, 200, {ok: true, id, ...info});
        }
        if ((m = p.match(/^\/api\/own\/([\w-]+)\/export$/)) && req.method === 'GET') {
            const r = own.get(m[1]);
            if (!r) return sendJSON(res, 404, {error: tx('Route unbekannt', 'Unknown route')});
            const fname = exportFileName(r.name);
            res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
                'Content-Disposition': `attachment; filename="${fname.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fname)}`});
            return res.end(JSON.stringify(exportRoute(r), null, 1) + '\n');
        }
        if ((m = p.match(/^\/api\/own\/([\w-]+)$/))) {
            if (req.method === 'DELETE') { const ok = own.remove(m[1]); refreshOwn(m[1], true); return sendJSON(res, 200, {ok}); }
            const r = own.get(m[1]);
            if (!r) return sendJSON(res, 404, {error: tx('Route unbekannt', 'Unknown route')});
            return sendJSON(res, 200, r);
        }
        if (p === '/api/settings' && req.method === 'POST') {
            // Nur Anzeige und Auswahl der Routen; an Zwift wird nichts gesendet. Auch vom Handy aus erlaubt.
            const body = await readBody(req);
            applySettings(body);
            return sendJSON(res, 200, {ok: true, sport: settings.sport, lang: getLang(), units: settings.units, theme: settings.theme, hud: settings.hud});
        }
        const page = p === '/' ? 'index.html' : p === '/steuerung' || p === '/control' ? 'steuerung.html'
            : p === '/planer' || p === '/planner' ? 'planer.html' : p === '/daten' || p === '/data' ? 'daten.html' : p === '/zertifikat' || p === '/certificate' ? 'zertifikat.html' : path.normalize(p).replace(/^([/\\])+/, '');
        const file = path.join(ROOT, 'public', page);
        if (!file.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            res.writeHead(404); res.end('Nicht gefunden'); return;
        }
        const type = MIME[path.extname(file)] || 'application/octet-stream';
        if (file.endsWith('.mp4')) {
            // Safari spielt Videos nur ab, wenn der Server Teilabrufe (Range) beantwortet
            const buf = fs.readFileSync(file);
            const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
            if (!m || (m[1] === '' && m[2] === '')) {
                res.writeHead(200, {'Content-Type': type, 'Content-Length': buf.length, 'Accept-Ranges': 'bytes', 'Cache-Control': 'max-age=86400'});
                return res.end(buf);
            }
            let start = m[1] === '' ? buf.length - Number(m[2]) : Number(m[1]);
            let end = m[1] === '' || m[2] === '' ? buf.length - 1 : Math.min(Number(m[2]), buf.length - 1);
            start = Math.max(0, start);
            if (start > end || start >= buf.length) {
                res.writeHead(416, {'Content-Range': `bytes */${buf.length}`}); return res.end();
            }
            res.writeHead(206, {'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${buf.length}`,
                'Accept-Ranges': 'bytes', 'Cache-Control': 'max-age=86400'});
            return res.end(buf.subarray(start, end + 1));
        }
        res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-store'});
        // Seiten und App-Name gleich in Sprache und Sportart ausliefern (keine Beschriftung, die erst umspringt)
        if (/\.html$|\.webmanifest$/.test(file)) return res.end(localize(file));
        fs.createReadStream(file).pipe(res);
    } catch (e) {
        sendJSON(res, 500, {error: e.message});
    }
};

// http für den Zwift-PC, zusätzlich https fürs Heimnetz: Nur auf sicheren Seiten darf der Browser
// den Bildschirm wach halten. Das Zertifikat ist selbst signiert (einmalige Warnung im Browser).
// Reihenfolge: typische Heimnetze (192.168.x) zuerst, virtuelle Adapter (Hyper-V/WSL meist 172.x) zuletzt,
// selbst vergebene 169.254.x gar nicht – die erste Adresse zeigt die Steuerung als QR-Code.
const ipRank = ip => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2;
const lanIps = Object.values(os.networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map(a => a.address).sort((a, b) => ipRank(a) - ipRank(b));
const server = http.createServer(handler);
let httpsOn = false, probeOn = false, certPem = null;
try {
    const ca = loadOrCreateCert(DATA, lanIps);
    certPem = ca.cert; // zum Installieren: das Navi-Zertifikat (Stammstelle)
    // Die Seiten zeigen ein davon ausgestelltes Zertifikat (siehe issueCert in selfsigned.mjs)
    https.createServer({cert: ca.server.cert, key: ca.server.key}, handler).listen(HTTPS_PORT, '0.0.0.0', () => { httpsOn = true; })
        .on('error', e => console.warn(`https nicht verfügbar: ${e.message}`));
    // Nur für die Prüfung (/api/ping), mit einem vom Navi-Zertifikat ausgestellten Zertifikat
    const probe = makeProbeCert(ca);
    https.createServer({cert: probe.cert, key: probe.key}, (req, res) => {
        if (req.url.split('?')[0] !== '/api/ping') { res.writeHead(404); return res.end(); }
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*'});
        res.end(JSON.stringify({ok: true, app: 'zidekick', kind: PORT_KIND}));
    }).listen(PROBE_PORT, '0.0.0.0', () => { probeOn = true; })
        .on('error', e => console.warn(`Zertifikatsprüfung nicht verfügbar: ${e.message}`));
} catch (e) {
    console.warn(`https nicht verfügbar: ${e.message}`);
}

server.on('error', e => {
    console.error(e.code === 'EADDRINUSE'
        ? (portChoice.explicit ? `Port ${PORT} ist belegt – läuft schon ZIDEKICK oder ein anderes Programm auf diesem Port? (anderer Port: --port <Zahl>)`
            : `Port ${PORT} ist belegt – läuft schon ZIDEKICK oder ein anderes Programm auf diesem Port? Bitte ZIDEKICK neu starten.`)
        : `Server-Fehler: ${e.message}`);
    setTimeout(() => process.exit(1), 200);
});
server.listen(PORT, '0.0.0.0', () => {
    // Erst nach erfolgreichem Binden öffnen. Ein fremder Dienst kann keine Bereitschaft vortäuschen.
    if (nativeLauncher) tellLauncher(`ready ${PORT}`);
    if (MAC && args.includes('--mac-open') && !REPLAY_FILE && !args.includes('--ohne-fenster')) {
        spawn('/usr/bin/open', [`http://127.0.0.1:${PORT}/steuerung`], {stdio: 'ignore'})
            .on('error', e => console.warn('Steuerung nicht geöffnet:', e.message));
    }
    console.log(`${appName(true)} läuft${DEMO ? ' im DEMO-Modus' : ''}${RUN ? ' (Laufen)' : ''}.`);
    console.log(db.source ? `  Routendaten: ${db.byHash.size} Routen aus ${db.source}` : '  Zwift-Daten nicht gefunden: Ordner in der Steuerung angeben.');
    console.log(zwift.install ? `  Zwift-Programm: ${zwift.install}` : '  Zwift-Programm nicht gefunden: ohne Kreuzungen und Landkarte (Ordner in der Steuerung angeben).');
    console.log(`  Am Zwift-PC:  http://localhost:${PORT}`);
    console.log(`  Steuerung:    http://localhost:${PORT}/steuerung  (Anmeldung, Rad/Laufen, Sprache)`);
    for (const address of lanIps) {
        console.log(`  Im Heimnetz:  https://${address}:${HTTPS_PORT}  (hält den Bildschirm wach; einmalige Zertifikatswarnung bestätigen)`);
        console.log(`           oder http://${address}:${PORT}`);
    }
    if (lanIps.length) console.log('  Fürs Handy: QR-Code in der Steuerung scannen.');
    makeLand();
    // Fahrtenarchiv: 60 s nach dem Start, danach alle 5 min (jeweils nur ohne laufende Fahrt)
    if (ARCHIVE_ON) setTimeout(() => { runArchive(); setInterval(runArchive, 5 * 60 * 1000); }, 60 * 1000);
    if (!DEMO) {
        let live = false; // false, solange das vorhandene Log nur nachgelesen wird
        log.on('route', r => {
            console.log(`Log: Route gewählt – ${r.name}`);
            // Eine eigene Route bleibt gewählt: In Zwift fährt man dafür ohnehin eine Zwift-Route an.
            ride.zwiftRoute({keepManual: isOwnHash(ride.manualHash), live});
        });
        log.on('session', () => ride.newWorld()); // neue Welt geladen: Distanz beginnt bei 0
        // Wertung gestartet/beendet: mit Zeitpunkt in die nächste Zeile der Mitschrift (nur live gelesene
        // Zeilen bzw. beim Nachspielen eingespeiste). Ein „NEW PR!“ meldet dasselbe Ziel nochmals mit pr;
        // steht es schon in einer Zeile, folgt es als Nachtrag mit gleichem Zeitpunkt.
        log.on('segment', e => {
            if (!replay && !log.live) return;
            if (e.t == null) e.t = replay?.now ?? Date.now();
            if (!segPending.includes(e)) segPending.push(e);
            if (segPending.length > 200) segPending.splice(0, segPending.length - 200);
        });
        // Zwift hat eine Wertung gestoppt: Lage daraus lernen (nur im laufenden Betrieb, nicht beim Nachlesen).
        log.on('timing', t => {
            const named = learner.setName(t.hash, t.name);
            if (named && db.byWorld.has(named.world)) { mapSegments(db.byWorld.get(named.world), learner.byWorld()[named.world]); segVer++; }
            if (!live) return;
            const route = ride.tracker?.route;
            // Climb Portal: keine Wertungen lernen (Portal-Straßen gehören zu keiner Welt der Routenliste)
            if (!route || route.portal || !db.byWorld.has(route.world)) return;
            const tryLearn = retry => {
                const e = learner.learn({...t, history, world: route.world, heightScale: route.heightScale});
                if (e) {
                    mapSegments(db.byWorld.get(route.world), learner.byWorld()[route.world]);
                    segVer++;
                    console.log(`Wertung gelernt: ${(e.len / 100).toFixed(0)} m auf Straße ${e.a.road} (Kennung ${e.hash})`);
                } else if (retry) {
                    setTimeout(() => tryLearn(false), 5000); // die Messung vom Zieldurchlauf ist evtl. noch nicht da
                }
            };
            tryLearn(true);
        });
        live = true;
        if (replay) return; // Nachspielen: kein echtes Log, keine Abfragen, kein Browser; Schritte per /api/nachspielen
        log.start();
        if (!api.loggedIn) console.log('  Noch nicht angemeldet: Steuerung am Zwift-PC öffnen und mit dem Zwift-Konto anmelden.');
        // Kontrollfenster im Standardbrowser öffnen (nur am Zwift-PC, abschaltbar mit --ohne-fenster)
        if (process.platform === 'win32' && !args.includes('--ohne-fenster')) {
            try { spawn('cmd', ['/c', `start "" "http://localhost:${PORT}/steuerung"`], {detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true}).unref(); }
            catch (e) { console.warn('Steuerung nicht geöffnet:', e.message); }
        }
    }
    loop();
});
