// Prüft die Schnittstellen der Datenseite (/api/daten…): Server im Demo-Modus mit eigenem Datenordner,
// darin eine erfundene Mitschrift; kein Zwift-Ordner, keine Anmeldung. Aufruf: node test/datenseite-api.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {ROOT, checker} from './replay.mjs';
import {archiveState} from '../src/archive.mjs';
import {routeVersion} from '../src/attempts.mjs';

const {check, abort, report} = checker('Datenseite-Schnittstellen');
const PORT = +(process.env.ZK_TEST_PORT || 8812); // anderer Port per ZK_TEST_PORT, falls 8812 belegt ist
const MIN = 60000, STEP = 2000;
const L = 200000;            // Runde 2 km (cm)
const N = 120;               // Zeilen je Runde: 240 s
const OWN = [{id: 'aa11', name: 'Quick', world: 1, sport: 'ride', loop: true, distance: 200000, waypoints: [{road: 1, rt: 0.1}]},
    {id: 'bb22', name: 'Lightning', world: 1, sport: 'ride', loop: true, distance: 200000, waypoints: [{road: 2, rt: 0.2}]}];

// Erfundene Zeilen im Format von fahrt.jsonl (ohne athlete: FTP/Gewicht kommen aus der Vorgabe)
let clock = 0, odo = 0;
function rows(route, laps) {
    const out = [];
    for (let i = 0; i <= Math.round(laps * N); i++) {
        const p = i / N;
        clock += STEP;
        odo += i ? L / N / 100 : 0;
        out.push({t: clock, ms: 100, route, state: {measuredAt: clock - 500, distance: Math.round(odo), speed: 30, power: 200 + (i % 7) * 20, heartrate: 140,
            cadence: 85, altitude: 1000, climbing: Math.floor(i / 10), x: 0, z: 0, roadId: 1, routeId: 1, portal: false, forward: true, courseId: 8},
            track: {onRoute: true, phase: 'lap', lap: Math.floor(p) + 1, lapPos: (p % 1) * L, L, L0: 0, finished: false}, prog: null, offers: [], auto: null, zt: []});
    }
    return out;
}
const jsonl = r => r.map(x => JSON.stringify(x) + '\n').join('');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-datenseite-'));
clock = Date.now() - 2 * 24 * 60 * MIN;
const s1 = rows('Quick', 2);
clock += 60 * MIN; odo = 0;
// Zwift-Route ab 25 % der Runde (Mitschrift begann mitten in der Runde): Teilrunde
const s2 = rows('Flat Route', 1).slice(N / 4);
clock += 60 * MIN; odo = 0;
const s3 = rows('Lightning', 1);   // alte Zeilen ohne ownId: Zuordnung nur über den Namen
clock += 60 * MIN; odo = 0;
// neue Zeilen derselben Route: mit athlete, Kennung und Fingerabdruck (Version) der Route
const s4 = rows('Lightning', 1).map(x => ({...x, athlete: {ftp: null, kg: null}, ownId: 'bb22', ownVersion: routeVersion(OWN[1].waypoints)}));
fs.writeFileSync(path.join(dataDir, 'fahrt.jsonl'), jsonl([...s1, ...s2, ...s3, ...s4]));
fs.writeFileSync(path.join(dataDir, 'eigene-routen.json'), JSON.stringify(OWN));

// Port belegt (anderer ZIDEKICK läuft schon): abbrechen, statt dessen Archiv und Vorgaben zu verändern
if (await fetch(`http://localhost:${PORT}/api/status`).then(() => true, () => false)) {
    console.error(`Port ${PORT} ist belegt – anderen Server beenden oder ZK_TEST_PORT setzen.`);
    process.exit(1);
}

// Kein Zwift-Ordner (nicht vorhandener Pfad): keine FIT-Dateien, keine Routendaten
const srv = spawn(process.execPath, ['src/server.mjs', '--demo', '--daten', dataDir, '--port', String(PORT), '--https-port', String(PORT + 1),
    '--zwift-daten', path.join(dataDir, 'kein-zwift'), '--ohne-fenster'], {cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe']});
let out = '';
srv.stdout.on('data', d => { out += d; });
srv.stderr.on('data', d => { out += d; });
const base = `http://localhost:${PORT}`;
const get = async p => { const r = await fetch(base + p); return {code: r.status, body: await r.json()}; };
const post = async (p, body) => { const r = await fetch(base + p, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return {code: r.status, body: await r.json()}; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// /api/daten abfragen, bis keine Archivierung mehr läuft
async function settled() {
    for (let i = 0; i < 150; i++) {
        const r = await get('/api/daten');
        if (r.code === 200 && !r.body.running && !r.body.pending) return r;
        await sleep(200);
    }
    throw new Error('Archivierung endet nicht');
}

// Zustand für die Seite: während einer Fahrt kann ein Lauf nicht beginnen; ein ausstehender Neuaufbau
// (Vorgabe geändert) muss als pending gemeldet werden, sonst hält die Seite ihn für erledigt
{
    const ran = {running: false, again: false, rebuild: false, ran: true};
    check(JSON.stringify(archiveState(ran)) === '{"running":false,"pending":false}', 'Zustand: nichts zu tun', JSON.stringify(archiveState(ran)));
    check(JSON.stringify(archiveState({...ran, rebuild: true})) === '{"running":false,"pending":true}', 'Zustand: Neuaufbau wartet (Fahrt läuft) → pending', JSON.stringify(archiveState({...ran, rebuild: true})));
    check(archiveState({...ran, ran: false}).pending === true, 'Zustand: erster Lauf steht aus → pending');
    check(JSON.stringify(archiveState({...ran, running: true, rebuild: true})) === '{"running":true,"pending":false}', 'Zustand: Lauf im Gang → running, nicht pending');
    check(archiveState({...ran, again: true}).running === true, 'Zustand: Lauf folgt gleich → running');
    check(archiveState({...ran, rebuild: true, ran: false}, false).pending === false, 'Zustand: Archivierung aus → nie pending');
}

try {
    for (let i = 0; ; i++) {
        try { await fetch(base + '/api/status'); break; } catch {
            if (i > 150) throw new Error('Server startet nicht:\n' + out);
            await sleep(200);
        }
    }
    // Erster Abruf startet die Archivierung (sonst erst 60 s nach dem Start)
    const first = await get('/api/daten');
    check(first.code === 200 && first.body.running === true, 'erster Abruf: Archivierung läuft', JSON.stringify(first.body).slice(0, 200));
    let d = (await settled()).body;
    const quick = d.routes?.find(r => r.routeKey === 'own:aa11');
    const flat = d.routes?.find(r => r.routeKey === 'zwift:Flat Route');
    check(quick?.group === 'own' && quick?.name === 'Quick' && quick?.deleted === false, 'eigene Route Quick in der Liste', JSON.stringify(quick));
    check(quick?.attempts === 2 && quick?.laps === 2 && quick?.nearly === 0, 'Quick: 2 Versuche aus einer Fahrt mit 2 Runden', JSON.stringify(quick));
    check(flat?.group === 'zwift' && flat?.attempts === 1 && flat?.laps === 1, 'Zwift-Route Flat Route: 1 Versuch', JSON.stringify(flat));
    check(flat?.partial === 1 && flat?.partialFrom === 0.25 && quick?.partial === 0, 'Teilrunde gezählt (partial, partialFrom)', JSON.stringify({flat, q: quick?.partial}));
    check(quick?.world === 1 && flat?.world === 4, 'Welt je Route: eigene aus eigene-routen.json, Zwift-Route aus der Fahrt (courseId 8 → 4)', JSON.stringify({q: quick?.world, f: flat?.world}));
    check(d.routes?.every(r => 'world' in r), 'jede Route mit world', JSON.stringify(d.routes?.map(r => r.world)));
    check(d.worlds?.[1] === 'Watopia' && d.worlds?.[4] === 'New York' && Object.keys(d.worlds || {}).length === 2, 'Namen der vorkommenden Welten', JSON.stringify(d.worlds));
    check(d.routes?.length === 3, 'genau drei Routen', String(d.routes?.length));
    check(d.routes?.every(r => !('rides' in r) && !('km' in r)), 'Liste ohne Fahrtwerte');
    check(Math.abs(d.totals?.time - 4.75 * 240) <= 10 && Math.abs(d.totals?.dist - 9500) <= 1, 'Gesamtwerte: 4 Runden und 75 % einer Runde', JSON.stringify(d.totals));
    check(Array.isArray(d.totals?.zones) && d.totals.zones.length === 6 && d.totals.zones.every(z => z === 0), 'ohne FTP: Zonen leer', JSON.stringify(d.totals?.zones));
    check(d.olderRides?.ftp === null && d.olderRides?.kg === null, 'Vorgabe ältere Fahrten ohne Profil: leer', JSON.stringify(d.olderRides));
    check(/Fahrtenarchiv: 5 neue Fahrten/.test(out), 'Protokoll: Fahrtenarchiv: 5 neue Fahrten', out.split('\n').filter(l => /archiv/i.test(l)).join(' | '));

    let r = await get('/api/daten/route?key=' + encodeURIComponent('own:aa11'));
    check(r.code === 200 && r.body.name === 'Quick' && r.body.group === 'own', 'Route Quick abrufbar', JSON.stringify(r.body).slice(0, 200));
    check(r.body.rides?.length === 2 && r.body.rides.every(x => Array.isArray(x.km) && x.km.length === 2 && Array.isArray(x.q)), 'Fahrten mit km und q', String(r.body.rides?.length));
    check(r.body.rides?.[0]?.start < r.body.rides?.[1]?.start && r.body.rides?.[0]?.lap === 1, 'Fahrten nach Start geordnet');
    check(Array.isArray(r.body.versions) && r.body.versions.length === 1 && r.body.current === r.body.versions[0], 'eine Version, die aktuelle', JSON.stringify({v: r.body.versions, c: r.body.current}));
    check(r.body.rides?.[0]?.ftp === null && r.body.rides?.[0]?.ftpFrom === 'vorgabe', 'vor der Vorgabe: FTP leer', String(r.body.rides?.[0]?.ftp));

    // Altfahrt (Version aus der Rundenlänge) und neue Fahrt (Fingerabdruck) derselben Länge: beide vergleichbar
    r = await get('/api/daten/route?key=' + encodeURIComponent('own:bb22'));
    check(r.code === 200 && r.body.rides?.length === 2 && r.body.current === routeVersion(OWN[1].waypoints), 'Lightning: 2 Fahrten, aktuelle Version = Fingerabdruck', JSON.stringify({c: r.body.current, v: r.body.versions}));
    check(r.body.rides?.every(x => x.version === r.body.current) && r.body.versions?.length === 1, 'Altfahrt gleicher Länge zählt zur aktuellen Version', JSON.stringify({c: r.body.current, v: r.body.versions, r: r.body.rides?.map(x => x.version)}));

    r = await get('/api/daten/route?key=' + encodeURIComponent('zwift:Flat Route'));
    const fr = r.body.rides?.[0];
    check(fr?.partial === 0.25 && fr?.from === 500 && fr?.dist === 1500 && fr?.km?.length === 2 && fr.km[0].w != null && fr.q?.[0]?.w === null && fr.q?.[2]?.w != null, 'Teilrunde mit partial, from und km nach Lage in der Runde', JSON.stringify(fr && {p: fr.partial, f: fr.from, km: fr.km?.length}));

    r = await get('/api/daten/route?key=' + encodeURIComponent('own:gibtsnicht'));
    check(r.code === 404 && typeof r.body.error === 'string', 'unbekannte Route: 404', `${r.code} ${JSON.stringify(r.body)}`);
    r = await get('/api/daten/route');
    check(r.code === 404, 'ohne key: 404', String(r.code));

    r = await post('/api/daten/aeltere', {ftp: 'viel', kg: 82});
    check(r.code === 400 && typeof r.body.error === 'string', 'ungültige FTP: 400', `${r.code} ${JSON.stringify(r.body)}`);
    check(d.pending === false && d.running === false, 'nach dem Einlesen: weder running noch pending', JSON.stringify({running: d.running, pending: d.pending}));
    r = await post('/api/daten/aeltere', {ftp: 300, kg: 82});
    check(r.code === 200 && r.body.ok === true, 'Vorgabe gespeichert: {ok: true}', JSON.stringify(r.body));
    const after = (await get('/api/daten')).body;
    check(after.running === true || after.pending === true, 'direkt nach der Vorgabe: Neuaufbau läuft oder steht aus', JSON.stringify({running: after.running, pending: after.pending}));
    d = (await settled()).body;
    check(d.olderRides?.ftp === 300 && d.olderRides?.kg === 82, 'Vorgabe in /api/daten', JSON.stringify(d.olderRides));
    check(d.totals?.zones?.reduce((a, b) => a + b, 0) > 0, 'mit FTP: Zeit in Zonen', JSON.stringify(d.totals?.zones));
    r = await get('/api/daten/route?key=' + encodeURIComponent('own:aa11'));
    const r0 = r.body.rides?.[0];
    check(r0?.ftp === 300 && r0?.kg === 82 && r0?.ftpFrom === 'vorgabe', 'nach Neubau: FTP 300, Gewicht 82', JSON.stringify({ftp: r0?.ftp, kg: r0?.kg, from: r0?.ftpFrom}));
    check(r0?.stats?.if > 0, 'nach Neubau: IF berechnet', String(r0?.stats?.if));

    // Eigene Route gelöscht, andere umbenannt, dann Neubau (neue Vorgabe): Fahrten bleiben unter ihrer Kennung
    fs.writeFileSync(path.join(dataDir, 'eigene-routen.json'), JSON.stringify([{...OWN[1], name: 'Blitz'}]));
    d = (await get('/api/daten')).body;
    let gone = d.routes?.find(x => x.routeKey === 'own:aa11');
    check(gone?.deleted === true && gone?.name === 'Quick', 'gelöschte eigene Route: deleted', JSON.stringify(gone));
    r = await post('/api/daten/aeltere', {ftp: 310, kg: 82});
    check(r.code === 200 && r.body.ok === true, 'zweite Vorgabe gespeichert');
    d = (await settled()).body;
    gone = d.routes?.find(x => x.routeKey === 'own:aa11');
    const renamed = d.routes?.find(x => x.routeKey === 'own:bb22');
    check(gone?.deleted === true && gone?.name === 'Quick' && gone?.attempts === 2, 'nach Neubau: gelöschte Route bleibt own:aa11, deleted', JSON.stringify(gone));
    check(renamed?.deleted === false && renamed?.name === 'Blitz' && renamed?.attempts === 2, 'nach Neubau: umbenannte Route bleibt own:bb22 mit neuem Namen', JSON.stringify(renamed));
    check(!d.routes?.some(x => x.routeKey === 'zwift:Quick' || x.routeKey === 'zwift:Lightning') && d.routes?.length === 3, 'nach Neubau: keine Abspaltung als Zwift-Route', JSON.stringify(d.routes?.map(x => x.routeKey)));
    r = await get('/api/daten/route?key=' + encodeURIComponent('own:aa11'));
    check(r.code === 200 && r.body.rides?.length === 2 && r.body.rides[0].ftp === 310, 'nach Neubau: Fahrten der gelöschten Route mit neuer Vorgabe', `${r.code} ${r.body.rides?.[0]?.ftp}`);

    // Seite /daten (und /data): ausgeliefert, Skript fehlerfrei lesbar, verlinkt aus Anzeige und Steuerung
    for (const page of ['/daten', '/data']) {
        const res = await fetch(base + page);
        const html = await res.text();
        check(res.status === 200 && /text\/html/.test(res.headers.get('content-type') || ''), `${page}: Seite ausgeliefert`, String(res.status));
        check(html.includes('id="rides"') && html.includes('id="tabs"') && html.includes("'/api/daten'"), `${page}: Datenseite mit Fahrten, Reitern und Schnittstelle`);
    }
    {
        const html = await (await fetch(base + '/daten')).text();
        const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
        let syntax = null;
        try { for (const s of scripts) new Function(s); } catch (e) { syntax = e.message; }
        check(scripts.length > 0 && !syntax, 'Skript der Datenseite ohne Syntaxfehler', syntax || '');
        check(/class="grp"[^`]*aria-expanded/.test(html) && html.includes("'zk-daten-welt'") && html.includes('class="wbtn"') && html.includes('fromLabel(R.partial)'),
            'Datenseite: Gruppen zum Zuklappen, Weltfilter, Teilrunden-Knöpfe');
        check(html.includes('id="partNote"') && html.includes('aria-describedby="part-') && /cr\.world !== worldSel\) \{ worldSel = null/.test(html),
            'Datenseite: Teilrunden-Hinweis sichtbar und per aria-describedby, Weltfilter blendet ?route= nicht aus');
        const index = await (await fetch(base + '/')).text(), ctl = await (await fetch(base + '/steuerung')).text();
        check(/<a href="\/daten"[^>]*>Daten<\/a>/.test(index), 'Menü der Anzeige verlinkt die Datenseite');
        check(ctl.includes('href="/daten"') && ctl.includes('Daten öffnen ›'), 'Steuerung verlinkt die Datenseite');
    }
} catch (e) {
    abort(e);
} finally {
    srv.kill();
    await sleep(300);
    fs.rmSync(dataDir, {recursive: true, force: true});
}
report();
