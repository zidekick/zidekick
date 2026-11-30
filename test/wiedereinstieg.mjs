// Prüft den Wiedereinstieg in eine eigene Route nach einer falschen Abzweigung, nachgestellt nach der
// Fahrt vom 25.11.2026 („France one“, kein Rundkurs, Start und Ziel nebeneinander auf Straße 0):
// Bei km 33,2 bog Zwift nach Balloon Field ab, ein kurzes Verbindungsstück führt auf Straße 0 direkt
// an den Start der Route. Das Navi sprang damals sofort auf km 0, nach dem Wenden aufs Ziel (km 47).
// Richtig: zurück zur verlassenen Stelle führen und dort wieder einrasten.
// Aufruf: node test/wiedereinstieg.mjs
import fs from 'node:fs';
import path from 'node:path';
import {loadRoutes} from '../src/routes.mjs';
import {ownToRoute} from '../src/planner.mjs';
import {Tracker} from '../src/tracker.mjs';
import {guideFull} from '../src/offers.mjs';
import {ROOT, checker} from './replay.mjs';

const {check, report} = checker('Wiedereinstieg');
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'daten', 'wiedereinstieg-france.json'), 'utf8'));
const routes = loadRoutes().byWorld.get(fx.route.world);
const route = ownToRoute(routes, fx.route);
const tr = new Tracker(route, {joined: true});
tr.u = fx.u0; tr.goodDist = fx.rows[0].s.distance;

const clock = t => new Date(t).toLocaleTimeString('de-DE', {timeZone: 'Europe/Berlin'});
let minU = Infinity, maxU = 0, turnOnStart = false, straightAfter = false, back = null;
for (const {t, s} of fx.rows) {
    const snap = tr.update(s, t);
    const hint = guideFull(routes, route, s, snap).hint;
    const at = clock(t);
    if (at >= '10:55:39' && at < '10:57:04') {
        minU = Math.min(minU, snap.u); maxU = Math.max(maxU, snap.u);
        if (s.roadId === 0 && s.forward && hint?.turn === 'wenden') turnOnStart = true;
        if (s.roadId === 0 && !s.forward && hint?.kind === 'back' && hint.turn !== 'wenden') straightAfter = true;
    }
    if (at >= '10:57:04' && back == null) back = snap;
}
check(minU > 3300000 && maxU < 3400000, 'abseits bleibt die Stelle bei km 33 (kein Sprung zu Start oder Ziel)', `${Math.round(minU / 100)}–${Math.round(maxU / 100)} m`);
check(turnOnStart, 'auf dem Startstück: wenden, zurück zur verlassenen Stelle');
check(straightAfter, 'nach dem Wenden: weiter zur Route, kein zweites Wenden');
check(back && !back.offRoute && back.u > 3330000 && back.u < 3340000, 'zurück auf Straße 26: sofort wieder auf der Route bei km 33,3', JSON.stringify(back && {u: Math.round(back.u / 100), off: back.offRoute}));

// Beim Losfahren (gleiche Fahrt): Gespawnt auf Straße 26 gegen die Richtung eines Stücks bei km 30.
// Der Weg zum Start geht geradeaus weiter und dann rechts – kein „wenden“, bis man selbst wendet.
{
    const t2 = new Tracker(route, {joined: true});
    let firstHint = null, wrongBeforeTurn = false, locked = null;
    for (const {t, s} of fx.startRows) {
        const snap = t2.update(s, t);
        const hint = guideFull(routes, route, s, snap).hint;
        const at = clock(t);
        if (at < '10:50:10' && !s.forward) { firstHint ??= hint; if (snap.wrongWay || hint?.turn === 'wenden') wrongBeforeTurn = true; }
        if (snap.u != null && locked == null) locked = snap.u;
    }
    check(!wrongBeforeTurn, 'Losfahren: kein „wenden“, solange man richtig zum Start fährt');
    check(firstHint?.turn === 'rechts' && firstHint.back > 200 && firstHint.back < 260, 'Losfahren: rechts abbiegen, Start in rund 240 m', JSON.stringify(firstHint));
    check(locked != null && locked < 5000, 'am Start eingerastet', `${locked}`);
}

report();
