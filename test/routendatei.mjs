// Prüft Export und Import eigener Routen als Datei (src/routefile.mjs): Hin und zurück unverändert,
// fehlerhafte und manipulierte Dateien werden mit Grund abgelehnt. Aufruf: node test/routendatei.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checker} from './replay.mjs';
import {OwnRoutes} from '../src/planner.mjs';
import {exportRoute, exportFileName, parseRouteFile, uniqueName, cleanName, MAX_WAYPOINTS} from '../src/routefile.mjs';

const {check, report} = checker('Routendatei');
const worlds = {1: 'Watopia', 10: 'France'};
const roads = {1: new Set([5, 81, 149]), 10: new Set([3])};
const ctx = {worlds, hasRoad: (w, r) => !!roads[w]?.has(r)};
const entry = {id: 'ab12cd34', name: 'Um den Pudding', world: 1, sport: 'ride', loop: true, distance: 873598, ascent: 12882,
    saved: '2026-11-22T21:11:37.838Z', waypoints: [{road: 81, rt: 0.922315, x: 87896, z: 193313}, {road: 149, rt: 0.5, x: -416462, z: 430321}]};

// Hin und zurück
const file = JSON.parse(JSON.stringify(exportRoute(entry)));
check(file.format === 'zidekick-route' && file.version === 1, 'Export: Kennung und Version');
check(!('id' in file) && !('saved' in file), 'Export: keine Kennung und kein Speicherdatum');
const back = parseRouteFile(file, ctx);
check(!back.error, 'Import der eigenen Datei', back.error);
check(back.route && back.route.name === entry.name && back.route.world === 1 && back.route.loop === true && back.route.sport === 'ride', 'Import: Felder');
check(JSON.stringify(back.route?.waypoints) === JSON.stringify(entry.waypoints), 'Import: Wegpunkte unverändert');

// Fremde Felder werden verworfen
const extra = parseRouteFile({...file, id: 'evil', distance: 1, html: '<script>', waypoints: file.waypoints.map(w => ({...w, onclick: 'x'}))}, ctx);
check(!extra.error && Object.keys(extra.route).sort().join() === 'loop,name,sport,waypoints,world', 'Import: nur bekannte Felder', JSON.stringify(extra.route && Object.keys(extra.route)));
check(extra.route && extra.route.waypoints.every(w => Object.keys(w).join() === 'road,rt,x,z'), 'Import: Wegpunkte nur mit road, rt, x, z');

// Name: bleibt Text, Steuerzeichen raus, gekürzt
const tag = parseRouteFile({...file, name: '<img src=x onerror=alert(1)>'}, ctx);
check(tag.route?.name === '<img src=x onerror=alert(1)>', 'Name mit HTML bleibt reiner Text (Seiten zeigen ihn als Text)');
check(cleanName('A\u0000B\nC\u202eD  E') === 'A B C D E', 'Name: Steuer- und Richtungszeichen raus', cleanName('A\u0000B\nC\u202eD  E'));
check(parseRouteFile({...file, name: 'x'.repeat(500)}, ctx).route?.name.length === 80, 'Name auf 80 Zeichen gekürzt');

// Abgelehnt, jeweils mit Grund
const bad = {
    'kein Objekt': [1, 2],
    'null': null,
    'falsche Kennung': {...file, format: 'gpx'},
    'neuere Version': {...file, version: 2},
    'Version als Text': {...file, version: '1'},
    'Name fehlt': {...file, name: undefined},
    'Name leer': {...file, name: ' \n\t '},
    'Name kein Text': {...file, name: {toString: 1}},
    'unbekannte Welt': {...file, world: 99},
    'Welt als Text': {...file, world: '1'},
    'Prototyp-Welt': {...file, world: '__proto__'},
    'Sportart unbekannt': {...file, sport: 'swim'},
    'Rundkurs kein Wahrheitswert': {...file, loop: 'ja'},
    'Wegpunkte fehlen': {...file, waypoints: undefined},
    'nur ein Wegpunkt': {...file, waypoints: [file.waypoints[0]]},
    'zu viele Wegpunkte': {...file, waypoints: Array.from({length: MAX_WAYPOINTS + 1}, () => file.waypoints[0])},
    'Wegpunkt null': {...file, waypoints: [file.waypoints[0], null]},
    'Straße als Text': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], road: '149'}]},
    'Straße negativ': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], road: -1}]},
    'Straße unbekannt': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], road: 812}]},
    'Straße aus anderer Welt': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], road: 3}]},
    'Stelle über 1': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], rt: 1.5}]},
    'Stelle NaN (als null)': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], rt: null}]},
    'Koordinate riesig': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], x: 1e12}]},
    'Koordinate Text': {...file, waypoints: [file.waypoints[0], {...file.waypoints[1], z: '1; rm -rf'}]},
};
for (const [what, data] of Object.entries(bad)) {
    const r = parseRouteFile(data, ctx);
    check(typeof r.error === 'string' && r.error.length > 5 && !r.route, 'abgelehnt: ' + what, JSON.stringify(r).slice(0, 120));
}
check(/812/.test(parseRouteFile(bad['Straße unbekannt'], ctx).error) && /Watopia/.test(parseRouteFile(bad['Straße unbekannt'], ctx).error),
    'Grund nennt Straße und Welt', parseRouteFile(bad['Straße unbekannt'], ctx).error);
check(/Wegpunkt 2/.test(parseRouteFile(bad['Stelle über 1'], ctx).error), 'Grund nennt die Nummer des Wegpunkts');

// Laufroute bleibt Laufroute, fehlende Sportart heißt Rad
check(parseRouteFile({...file, sport: 'run'}, ctx).route?.sport === 'run', 'Sportart Laufen bleibt');
check(parseRouteFile({...file, sport: undefined}, ctx).route?.sport === 'ride', 'ohne Sportart: Rad');

// Namen bei Gleichheit nummerieren
check(uniqueName('Quick', ['Lightning']) === 'Quick', 'freier Name bleibt');
check(uniqueName('Quick', ['quick', 'Quick (2)']) === 'Quick (3)', 'gleicher Name wird nummeriert', uniqueName('Quick', ['quick', 'Quick (2)']));
check(uniqueName('y'.repeat(80), ['y'.repeat(80)]).length <= 80, 'nummerierter Name bleibt bei 80 Zeichen');

// Dateiname
check(exportFileName('Um den Pudding') === 'Um den Pudding.zidekick.json', 'Dateiname');
check(exportFileName('../a/b:c*?"<>|') === 'a b c.zidekick.json', 'Dateiname ohne Pfad- und Sonderzeichen', exportFileName('../a/b:c*?"<>|'));
check(exportFileName('') === 'Route.zidekick.json', 'Dateiname ohne Namen');

// Gespeicherte Länge an den aktuellen Planer angleichen (OwnRoutes.refreshLengths)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-own-'));
const ownFile = path.join(dir, 'eigene-routen.json');
fs.writeFileSync(ownFile, JSON.stringify([{...entry, distance: 518286, ascent: 10}, {...entry, id: 'ee', distance: 100, ascent: 1}, {...entry, id: 'ff', world: 99}]));
const own = new OwnRoutes(ownFile);
const wpsBefore = JSON.stringify(own.list.map(r => r.waypoints));
const n = own.refreshLengths(r => r.world === 99 ? null : r.id === 'ee' ? {distance: 100, ascent: 1} : {distance: 499996, ascent: 0});
const saved = JSON.parse(fs.readFileSync(ownFile, 'utf8'));
check(n === 1, 'Länge: nur die abweichende Route geändert', String(n));
check(saved[0].distance === 499996 && saved[0].ascent === 0, 'Länge: neue Werte gespeichert', JSON.stringify(saved[0]).slice(0, 80));
check(saved[2].distance === entry.distance, 'Länge: Route ohne Ergebnis bleibt');
check(JSON.stringify(saved.map(r => r.waypoints)) === wpsBefore, 'Länge: Wegpunkte unverändert');
const mtime = fs.statSync(ownFile).mtimeMs;
check(own.refreshLengths(r => r.world === 99 ? null : r.id === 'ee' ? {distance: 100, ascent: 1} : {distance: 499996, ascent: 0}) === 0 && fs.statSync(ownFile).mtimeMs === mtime,
    'Länge: ohne Abweichung wird nichts geschrieben');
fs.rmSync(dir, {recursive: true, force: true});

report();
