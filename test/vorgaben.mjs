// Prüft die Vorgaben des Testpakets (vorgaben/): gelernte Wertungen und Startpunkte werden zusätzlich
// gelesen, eigene gehen vor und nur eigene werden gespeichert; Beispielrouten nur beim ersten Start.
// Aufruf: node test/vorgaben.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checker} from './replay.mjs';
import {SegmentLearner} from '../src/learn.mjs';
import {LearnedStarts} from '../src/spawns.mjs';
import {OwnRoutes} from '../src/planner.mjs';

const {check, abort, report} = checker('Vorgaben');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-vorgaben-'));
const seed = path.join(dir, 'vorgaben'), data = path.join(dir, 'data');
fs.mkdirSync(seed); fs.mkdirSync(data);
const w = (d, f, o) => fs.writeFileSync(path.join(d, f), JSON.stringify(o));
const r = (d, f) => JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
try {
    // Wertungen: Vorgabe A und B, eigene B (geht vor)
    const seg = (hash, len) => ({hash, world: 1, a: {road: 1, rt: 0.1, forward: true}, b: {road: 1, rt: 0.2, forward: true}, len, climb: 0, seen: 1});
    w(seed, 'wertungen.json', {A: seg('A', 100000), B: seg('B', 200000)});
    w(data, 'wertungen.json', {B: seg('B', 250000)});
    const L = new SegmentLearner(path.join(data, 'wertungen.json'), path.join(seed, 'wertungen.json'));
    check(L.entries.A?.len === 100000 && L.entries.B?.len === 250000, 'Wertungen: Vorgabe gelesen, eigene geht vor', JSON.stringify(L.byWorld()));
    // Neue Messung für C: gespeichert werden nur eigene (B, C), nicht die Vorgabe A
    const history = Array.from({length: 31}, (_, i) => ({t: i * 2000, road: 1, rt: 0.1 + i * 0.005, forward: true, dist: i * 30, alt: 0}));
    const WORLD_EPOCH_MS = 1414016074400;
    L.learn({hash: 'C', worldTime: (60000 - WORLD_EPOCH_MS) / 1000, seconds: 30, history, world: 1});
    const saved = r(data, 'wertungen.json');
    check(Object.keys(saved).sort().join() === 'B,C', 'Wertungen: nur selbst gemessene gespeichert', Object.keys(saved).join());

    // Startpunkte
    const sp = (road, x) => ({road, rt: 0.5, fwd: true, x, z: 0, at: 1});
    w(seed, 'startpunkte.json', {1: sp(10, 0), 2: sp(20, 0)});
    w(data, 'startpunkte.json', {2: sp(21, 0)});
    const S = new LearnedStarts(path.join(data, 'startpunkte.json'), path.join(seed, 'startpunkte.json'));
    check(S.get(1)?.road === 10 && S.get(2)?.road === 21, 'Startpunkte: Vorgabe gelesen, eigene geht vor');
    S.note(3, {roadId: 30, roadTime: 0.4, forward: true, x: 5, z: 5, distance: 0, speed: 0});
    check(Object.keys(r(data, 'startpunkte.json')).sort().join() === '2,3', 'Startpunkte: nur selbst gelernte gespeichert', Object.keys(r(data, 'startpunkte.json')).join());

    // Beispielroute: nur, solange es keine eigene Datei gibt
    w(seed, 'eigene-routen.json', [{id: 'x1', name: 'Lightning'}]);
    const O = new OwnRoutes(path.join(data, 'eigene-routen.json'), path.join(seed, 'eigene-routen.json'));
    check(O.get('x1')?.name === 'Lightning', 'erster Start: Beispielroute im Planer');
    O.list = []; O.save(); // im Planer gelöscht
    const O2 = new OwnRoutes(path.join(data, 'eigene-routen.json'), path.join(seed, 'eigene-routen.json'));
    check(O2.list.length === 0, 'gelöschte Beispielroute kommt nicht wieder');
    const O3 = new OwnRoutes(path.join(data, 'ohne.json'));
    check(O3.list.length === 0, 'ohne Vorgaben (Entwicklungsordner): leer wie bisher');
} catch (e) {
    abort(e);
} finally {
    fs.rmSync(dir, {recursive: true, force: true});
}
report();
