// Baut ein Paket fürs Weitergeben an Tester: ein ZIP mit allem, was ZIDEKICK braucht, samt
// eigenem Node.js (node.exe aus der Node-Installation dieses PCs). Beim Tester: entpacken,
// „ZIDEKICK starten.cmd“ doppelklicken – keine Node-Installation nötig.
//
// Nicht im Paket: data/ (Anmeldung, eigene Routen, Fahrtmitschriften, Gelerntes), test/, tools/.
// Keine Kartendaten aus Zwift: ZIDEKICK erzeugt sie beim ersten Start aus der Zwift-Installation
// des Testers (src/landbuild.mjs, nur die gemessene Lage der Kacheln steht in src/landfit.json).
//
// Aufruf: node tools/make-package.mjs [patch|minor|major|<x.y.z>]  →  dist/ZIDEKICK-<Version>.zip
//   (npm run paket -- patch). Mit Angabe wird vorher die Version in package.json erhöht bzw. gesetzt,
//   ohne bleibt sie.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = path.join(ROOT, 'package.json');
const pkg = JSON.parse(fs.readFileSync(PKG, 'utf8'));

// Neue Version aus der Angabe, oder null (keine Angabe); Abbruch bei unbekannter Angabe
function nextVersion(arg, cur) {
    if (!arg) return null;
    if (/^\d+\.\d+\.\d+$/.test(arg)) return arg;
    const v = String(cur).split('.').map(Number);
    if (v.length !== 3 || v.some(Number.isNaN)) { console.error(`Version „${cur}“ in package.json ist nicht x.y.z.`); process.exit(1); }
    if (arg === 'patch') return `${v[0]}.${v[1]}.${v[2] + 1}`;
    if (arg === 'minor') return `${v[0]}.${v[1] + 1}.0`;
    if (arg === 'major') return `${v[0] + 1}.0.0`;
    console.error(`Unbekannte Angabe „${arg}“. Möglich: patch, minor, major oder eine Version wie 0.2.0.`);
    process.exit(1);
}
const bump = nextVersion(process.argv[2], pkg.version);

if (process.platform !== 'win32') { console.error('Das Paket enthält node.exe für Windows und wird unter Windows gebaut.'); process.exit(1); }
const major = +process.versions.node.split('.')[0], need = +String(pkg.engines?.node || '').replace(/\D+/g, '') || 0;
if (major < need) { console.error(`Node ${process.versions.node} ist älter als ${pkg.engines.node}.`); process.exit(1); }
// Erst nach den Prüfungen erhöhen, damit ein Abbruch die Version nicht verändert. Nur die Zeile mit
// der Version ersetzen, damit der Rest der Datei bleibt, wie er ist.
// Änderungsprotokoll: Abschnitt „Unveröffentlicht“ (mit der vorgeschlagenen Version) wird beim
// Erhöhen zur neuen Version mit Datum; darüber kommt ein neuer, leerer Abschnitt.
const CHANGELOG = path.join(ROOT, 'CHANGELOG.md');
const UNRELEASED = /^## Unveröffentlicht[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m;
const changelog = fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, 'utf8') : null;
const pending = changelog?.match(UNRELEASED);
const proposal = pending?.[1].match(/^Vorschlag:\s*(\S+)/m)?.[1];
const pendingItems = pending ? pending[1].replace(/^Vorschlag:.*$/m, '').trim() : '';
if (bump) {
    const text = fs.readFileSync(PKG, 'utf8');
    fs.writeFileSync(PKG, text.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${bump}"`));
    console.log(`Version ${pkg.version} → ${bump}`);
    pkg.version = bump;
    if (pending && pendingItems) {
        const today = new Date().toLocaleDateString('sv-SE'); // JJJJ-MM-TT
        fs.writeFileSync(CHANGELOG, changelog.replace(UNRELEASED, `## Unveröffentlicht\n\n## ${bump} – ${today}\n\n${pendingItems}\n\n`));
        console.log(`CHANGELOG.md: „Unveröffentlicht“ ist jetzt ${bump}${proposal && proposal !== bump ? ` (vorgeschlagen war ${proposal})` : ''}.`);
    } else if (changelog) {
        console.warn('CHANGELOG.md: unter „Unveröffentlicht“ steht nichts – Änderungen bitte nachtragen.');
    }
} else if (pendingItems) {
    console.warn(`CHANGELOG.md: Es gibt unveröffentlichte Änderungen${proposal ? ` (Vorschlag ${proposal}: npm run paket -- ${proposal})` : ''}; das Paket bleibt bei ${pkg.version}.`);
}
const NAME = `ZIDEKICK-${pkg.version}`;
// Gebaut wird in einem eigenen Zwischenordner (dist/_bau), der danach wieder verschwindet. Ein
// entpackter Ordner dist/<Name> (vielleicht mit laufendem ZIDEKICK und eigenen Daten) bleibt unberührt.
const DIST = path.join(ROOT, 'dist'), STAGE = path.join(DIST, '_bau'), OUT = path.join(STAGE, NAME), ZIP = path.join(DIST, NAME + '.zip');

fs.rmSync(STAGE, {recursive: true, force: true});
fs.rmSync(ZIP, {force: true});
fs.mkdirSync(OUT, {recursive: true});

const copy = (rel, to = rel) => fs.cpSync(path.join(ROOT, rel), path.join(OUT, to), {recursive: true});
for (const rel of ['src', 'public', 'karten', 'package.json', 'README.md', 'README.en.md', 'CHANGELOG.md', 'LICENSE']) copy(rel);

// Vorgaben aus dem eigenen data/: gelernte Lagen der Wertungen und Startpunkte der Zwift-Routen (keine
// persönlichen Angaben, nur Straße und Stelle) sowie eine Beispielroute für den Planer. ZIDEKICK liest
// sie zusätzlich ein; was der Tester selbst lernt, geht vor (siehe learn.mjs, spawns.mjs, planner.mjs).
const SAMPLE_ROUTES = ['Lightning'];
const SEED = path.join(OUT, 'vorgaben');
fs.mkdirSync(SEED);
const seeded = [];
for (const f of ['wertungen.json', 'startpunkte.json']) {
    try {
        const n = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'))).length;
        fs.copyFileSync(path.join(ROOT, 'data', f), path.join(SEED, f));
        seeded.push(`${f} (${n})`);
    } catch { console.warn(`  data/${f} fehlt oder ist nicht lesbar – nicht mitgegeben.`); }
}
try {
    const mine = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'eigene-routen.json'), 'utf8'));
    const pick = mine.filter(r => SAMPLE_ROUTES.includes(r.name));
    for (const n of SAMPLE_ROUTES) if (!pick.some(r => r.name === n)) console.warn(`  Beispielroute „${n}“ nicht in data/eigene-routen.json gefunden.`);
    if (pick.length) { fs.writeFileSync(path.join(SEED, 'eigene-routen.json'), JSON.stringify(pick, null, 1)); seeded.push(`Beispielroute ${pick.map(r => r.name).join(', ')}`); }
} catch { console.warn('  data/eigene-routen.json fehlt – keine Beispielroute.'); }

// Eigenes Node.js mitgeben (mit Lizenz)
const nodeDir = path.dirname(process.execPath);
fs.mkdirSync(path.join(OUT, 'node'));
fs.copyFileSync(process.execPath, path.join(OUT, 'node', 'node.exe'));
// Die Windows-Installation von Node bringt keine LICENSE-Datei mit; dann den MIT-Hinweis selbst beilegen.
const lic = ['LICENSE', 'LICENSE.txt'].map(f => path.join(nodeDir, f)).find(f => fs.existsSync(f));
if (lic) fs.copyFileSync(lic, path.join(OUT, 'node', 'LICENSE.txt'));
else fs.writeFileSync(path.join(OUT, 'node', 'LICENSE.txt'), `Node.js ${process.version} (node.exe) – https://nodejs.org
Full license text including bundled third-party components: https://github.com/nodejs/node/blob/${process.version}/LICENSE

Node.js is licensed for use as follows:

Copyright Node.js contributors. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to
deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
IN THE SOFTWARE.
`.replace(/\n/g, '\r\n'));

// Startdateien: nehmen das mitgelieferte Node
const cmd = (comment, args) => [
    '@echo off',
    `rem ${comment}`,
    'cd /d "%~dp0"',
    `"%~dp0node\\node.exe" src\\server.mjs ${args}--hintergrund %*`,
    'if errorlevel 1 pause', ''].join('\r\n');
fs.writeFileSync(path.join(OUT, 'ZIDEKICK starten.cmd'), cmd('Startet ZIDEKICK im Hintergrund und oeffnet die Steuerung im Browser. Dieses Fenster schliesst sich von selbst.', ''));
fs.writeFileSync(path.join(OUT, 'ZIDEKICK Run starten.cmd'), cmd('Startet ZIDEKICK Run (Laufen) auf Port 8788. Nicht gleichzeitig mit ZIDEKICK starten.cmd laufen lassen.', '--laufen '));
fs.writeFileSync(path.join(OUT, 'Demo ohne Zwift.cmd'), cmd('Simulierte Fahrt zum Ausprobieren, ohne Zwift und ohne Anmeldung (Port 8789, neben einem laufenden ZIDEKICK).', '--demo --port 8789 '));

fs.writeFileSync(path.join(OUT, 'Tipps für den Start.txt'), `ZIDEKICK ${pkg.version} – Bike Computer for Zwift, Testversion
========================================

So geht's los (Windows-PC, auf dem Zwift läuft):

1. Tipp vor dem Entpacken: Rechtsklick auf die ZIP-Datei → Eigenschaften → unten „Zulassen“
   anhaken → OK. Das ist nicht nötig, erspart aber eine Rückfrage von Windows bei jedem Start
   („Herausgeber konnte nicht verifiziert werden“ oder „Der Computer wurde durch Windows
   geschützt“). Windows markiert Dateien aus dem Internet oder aus Mails so; kam das ZIP per
   USB-Stick, gibt es die Rückfrage gar nicht.
   Schon entpackt und die Rückfrage kommt? Einfach „Ausführen“ wählen (beim blauen Hinweis:
   „Weitere Informationen“ → „Trotzdem ausführen“) und das Häkchen „Vor dem Öffnen dieser Datei
   immer bestätigen“ entfernen. Oder einmal für den ganzen Ordner: im ZIDEKICK-Ordner PowerShell
   öffnen und eingeben:  Get-ChildItem -Recurse | Unblock-File
2. ZIP entpacken, z. B. nach Dokumente\\ZIDEKICK.
3. „ZIDEKICK starten.cmd“ einmal doppelklicken. Kurz erscheint ein schwarzes Fenster, das sich
   von selbst schließt; ZIDEKICK läuft dann unsichtbar im Hintergrund weiter und der Browser
   öffnet automatisch die Steuerung. Mehr musst du nicht anklicken.
   - Windows-Firewall fragt beim ersten Start: Zugriff für „Private Netzwerke“ erlauben.
     Sonst erreicht das Handy ZIDEKICK nicht.
   - In der Steuerung einmal mit dem Zwift-Konto anmelden.
   - Beenden: ganz unten in der Steuerung „ZIDEKICK BEENDEN“. Für Fehlerberichte: „Erweitert“ →
     Protokoll → „Kopieren“. Steuerung versehentlich geschlossen? Erneut doppelklicken öffnet sie wieder.
   - Danach liegen im Ordner die Verknüpfungen „ZIDEKICK“ und „ZIDEKICK Run“ mit dem ZIDEKICK-Symbol.
     Ab dann einfach diese doppelklicken (gern auch auf den Desktop oder in die Taskleiste ziehen).
4. Aufs Handy: In der Steuerung steht oben unter „Navi öffnen“ ein QR-Code. Das Handy ins selbe
   WLAN bringen, den Code mit der Kamera scannen, fertig.

Ohne Zwift ausprobieren: „Demo ohne Zwift.cmd“ doppelklicken.

Im Routenplaner liegt schon eine Beispielroute („Lightning“, Watopia, kurz). Wählen, losfahren:
ZIDEKICK führt zum Start und von dort um die Runde. Löschen geht im Planer.

Nichts muss installiert werden. ZIDEKICK bringt sein eigenes Node.js mit (Ordner „node“).
Deine Daten (Anmeldung, eigene Routen, Mitschriften) liegen getrennt davon in
%LOCALAPPDATA%\\ZIDEKICK. Der Ordner ist versteckt; in der Steuerung zeigt „Erweitert“ →
„Deine Daten“ den Pfad und „Ordner öffnen“ öffnet ihn. Zum Entfernen den Programmordner und den Datenordner löschen.

Neue Version: das laufende ZIDEKICK in der Steuerung beenden („ZIDEKICK BEENDEN“), das neue ZIP entpacken und starten.
Deine Daten sind gleich wieder da. Beim Umstieg von 0.6.1 oder älter kopiert ZIDEKICK sie beim
ersten Start aus dem alten Ordner, wenn er daneben liegt. Liegt er woanders: in der Steuerung unter
„Erweitert“ → „Deine Daten“ → „Daten aus einer älteren Version übernehmen“ angeben.

Fehler oder Ideen? Bitte mit Datum/Uhrzeit, Welt und Route melden, am besten mit einem
Bildschirmfoto vom Handy und dem Protokoll aus der Steuerung („Kopieren“; die Datei
protokoll.log im Datenordner enthält dasselbe).

Mehr: README.md (deutsch) / README.en.md (English).

---

Quick start (English): extract the ZIP, double-click “ZIDEKICK starten.cmd” once (the window closes,
ZIDEKICK runs in the background and the control page opens in your browser), allow private networks in the firewall prompt, sign in on the control page,
then scan the QR code with your phone. “QUIT ZIDEKICK” is at the bottom of the
control page, the log (“Copy” for bug reports) under “Advanced”. “Demo ohne Zwift.cmd” runs a demo.
After the first start, the shortcuts “ZIDEKICK” and “ZIDEKICK Run” with the ZIDEKICK icon are in the folder; use them from then on.
Updating: choose “QUIT ZIDEKICK” on the control page, extract the new ZIP and start it. Your routes, sign-in and
settings are kept in %LOCALAPPDATA%\\ZIDEKICK (control page: “Advanced” → “Your data”). Coming from 0.6.1 or older, they
are copied on the first start if the old folder is next to the new one; otherwise enter it there.
Tip: right-click the ZIP → Properties → Unblock before extracting. Not required, but it saves
a Windows security prompt on every start. Already extracted? Choose “Run” and untick “Always
ask before opening this file”, or run  Get-ChildItem -Recurse | Unblock-File  in PowerShell
inside the ZIDEKICK folder.
`.replace(/\n/g, '\r\n'));

// ZIP über Windows PowerShell (in Windows enthalten). PSModulePath nicht weitergeben: Aus einem
// PowerShell-7-Terminal gestartet, zeigt er auf die Module von PowerShell 7, und Windows PowerShell
// findet dann sein eigenes Compress-Archive nicht („Modul konnte nicht geladen werden“).
const env = {...process.env};
for (const k of Object.keys(env)) if (k.toLowerCase() === 'psmodulepath') delete env[k];
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Compress-Archive -Path '${OUT.replace(/'/g, "''")}' -DestinationPath '${ZIP.replace(/'/g, "''")}' -CompressionLevel Optimal`], {stdio: 'inherit', env});

fs.rmSync(STAGE, {recursive: true, force: true});

const mb = f => (fs.statSync(f).size / 1048576).toFixed(1);
console.log(`Paket gebaut: ${path.relative(ROOT, ZIP)} (${mb(ZIP)} MB)`);
console.log('  Zum Ausprobieren das ZIP irgendwo entpacken (ein schon entpackter Ordner wird nicht verändert).');
console.log(`  Node ${process.versions.node} ist enthalten; data/ ist nicht enthalten.`);
console.log(`  Vorgaben: ${seeded.join(', ') || 'keine'}.`);
