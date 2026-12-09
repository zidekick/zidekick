// Selbsttest ohne Zwift-Login: prüft Routendaten und Rundenlogik.
import {loadRoutes} from '../src/routes.mjs';
import {Tracker, pointAt} from '../src/tracker.mjs';

let failed = 0;
const check = (ok, msg) => { if (!ok) { failed++; console.log('FEHLER:', msg); } };

const db = loadRoutes();
console.log('Quelle:', db.source);
let total = 0, bad = 0, worst = [];
for (const [w, routes] of db.byWorld) {
    for (const r of routes) {
        total++;
        const lapM = r.lap.length / 100, leadM = (r.leadin?.length || 0) / 100;
        const errLap = Math.abs(lapM - r.distance) / Math.max(r.distance, 1);
        const errLead = Math.abs(leadM - r.leadinDistance);
        if (errLap > 0.02) { bad++; worst.push(`  Welt ${w} "${r.name}": Runde ${lapM.toFixed(0)} m (Zwift ${r.distance.toFixed(0)}), Anfahrt ${leadM.toFixed(0)} m (Zwift ${r.leadinDistance.toFixed(0)})`); }
    }
}
console.log(`Routen: ${total}, davon mit Längenabweichung: ${bad}`);
console.log(worst.slice(0, 15).join('\n'));
check(total > 100, 'zu wenige Routen gelesen');
check(bad / total < 0.1, 'zu viele Routen mit Längenabweichung');

// Simulierte Fahrt: 2,5 Runden auf dem 2015 Worlds Course, alle 2 s ein Messpunkt bei 36 km/h.
const route = db.byHash.get(2196019512);
check(!!route, '2015 Worlds Course nicht gefunden');
if (route) {
    console.log(`Testroute: ${route.name}, Runde ${(route.lap.length / 1e5).toFixed(2)} km, Anfahrt ${((route.leadin?.length || 0) / 100).toFixed(0)} m, Rundkurs: ${route.loop}`);
    const tr = new Tracker(route);
    const L0 = tr.L0, L = tr.L, step = 2000; // 20 m je Messpunkt
    let now = 0, laps = [], maxErr = 0;
    for (let u = 0; u < L0 + 2.5 * L; u += step) {
        const inLead = u < L0;
        const track = inLead ? route.leadin : route.lap;
        const dist = inLead ? u : (u - L0) % L;
        const p = pointAt(track, dist);
        const f = (dist - track.d[p.i]) / ((track.d[p.i + 1] ?? track.d[p.i]) - track.d[p.i] || 1);
        const t = track.t[p.i] + f * ((track.t[p.i + 1] ?? track.t[p.i]) - track.t[p.i]);
        const s = tr.update({roadId: track.road[p.i], roadTime: ((t % 1) + 1) % 1, x: p.x, z: p.z, speed: 36, distance: Math.round(u / 100)}, now += 2000);
        maxErr = Math.max(maxErr, Math.abs(s.u - u));
        if (laps.at(-1) !== s.lap) laps.push(s.lap);
    }
    console.log(`Runden erkannt: ${laps.join(' -> ')}, größte Abweichung: ${(maxErr / 100).toFixed(1)} m`);
    check(laps.join() === '1,2,3', 'Rundenzählung stimmt nicht');
    check(maxErr < 3000, 'Position weicht mehr als 30 m ab');

    // Gleiches nur über Koordinaten (ohne Straßenangabe).
    const tr2 = new Tracker(route);
    let maxErr2 = 0; now = 0;
    for (let u = 0; u < L0 + 1.2 * L; u += step) {
        const inLead = u < L0;
        const p = pointAt(inLead ? route.leadin : route.lap, inLead ? u : (u - L0) % L);
        const s = tr2.update({x: p.x, z: p.z, speed: 36, distance: Math.round(u / 100)}, now += 2000);
        if (s.u != null) maxErr2 = Math.max(maxErr2, Math.abs(s.u - u));
    }
    console.log(`Nur Koordinaten: größte Abweichung ${(maxErr2 / 100).toFixed(1)} m, Runde ${tr2.snapshot().lap}`);
    check(maxErr2 < 5000 && tr2.snapshot().lap === 2, 'Koordinaten-Zuordnung stimmt nicht');
}
// Routenplaner: Wegpunkte alle 1,5 km auf Zwift-Rundkursen (Watopia, Paris) setzen und als Runde
// planen. Der Planer muss überall einen Weg finden und meist die Länge der Zwift-Runde treffen
// (kürzer ist erlaubt, wenn es einen kürzeren Weg gibt; Mehrfachrunden und Achten weichen ab).
{
    const {planRoute} = await import('../src/planner.mjs');
    const {forSport} = await import('../src/routes.mjs');
    let n = 0, ok = 0, none = 0;
    for (const w of [1, 11]) {
        const routes = db.byWorld.get(w) || [];
        for (const r of routes.filter(r => r.loop && !r.eventOnly && forSport(r))) {
            const L = r.lap.length, K = Math.max(4, Math.ceil(L / 150000)), wps = [];
            for (let k = 0; k < K; k++) { const i = pointAt(r.lap, (k + 0.3) / K * L).i; wps.push({road: r.lap.road[i], rt: ((r.lap.t[i] % 1) + 1) % 1}); }
            const res = planRoute(routes, wps, {loop: true});
            n++;
            if (res.error) none++; else if (Math.abs(res.distance / L - 1) < 0.03 || res.distance < L) ok++;
        }
    }
    console.log(`Routenplaner: ${ok}/${n} Rundkurse passend nachgeplant, ohne Weg: ${none}`);
    check(n === 0 || (none === 0 && ok / n > 0.85), 'Routenplaner findet Zwift-Rundkurse nicht wieder');
    // Watopia: Straße 93 liegt hinter ihrer Überleitung auf 77 noch 70 m genau auf 77. Ein Wegpunkt
    // dort darf keine Wende erzwingen, der Planer nimmt dieselbe Stelle auf 77 (wie Route „wende?“).
    const w1 = db.byWorld.get(1) || [];
    if (w1.length) {
        const res = planRoute(w1, [{road: 93, rt: 0.544492}, {road: 93, rt: 0.178937}, {road: 77, rt: 0.443114}]);
        console.log(`Routenplaner, deckungsgleiche Straßen: ${res.error || `${(res.distance / 1e5).toFixed(2)} km, ${res.uturns.length}× wenden`}`);
        check(!res.error && res.uturns.length === 0 && res.distance < 120000, 'Routenplaner wendet auf deckungsgleicher Straße');
    }
}
// Eigene Route im Navi: Wegpunkte entlang einer Watopia-Runde mit Kreuzungen als Runde planen, als
// Navi-Route aufbereiten und mit Straßenangaben (wie von Zwift) abfahren. Positionsbestimmung und
// Runden müssen stimmen, und unterwegs muss es Abbiegehinweise geben.
{
    const {ownToRoute} = await import('../src/planner.mjs');
    const {guide} = await import('../src/offers.mjs');
    const {forSport} = await import('../src/routes.mjs');
    const routes = db.byWorld.get(1) || [];
    const changes = r => r.lap.road.reduce((n, x, i, a) => n + (i && x !== a[i - 1] ? 1 : 0), 0);
    const route = routes.filter(r => r.loop && !r.eventOnly && forSport(r) && r.lap.length < 2500000 && changes(r) >= 4)
        .sort((a, b) => a.lap.length - b.lap.length)[0];
    check(!!route, 'Keine Watopia-Runde mit Kreuzungen gefunden');
    if (route) {
    const wps = [];
    for (let k = 0; k < 6; k++) { const i = pointAt(route.lap, (k + 0.3) / 6 * route.lap.length).i; wps.push({road: route.lap.road[i], rt: ((route.lap.t[i] % 1) + 1) % 1}); }
    const ownR = ownToRoute(routes, {id: 'abc12345', name: 'Test', world: route.world, sport: 'ride', loop: true, waypoints: wps});
    check(!ownR.error, 'Eigene Route nicht aufbereitet: ' + ownR.error);
    if (!ownR.error) {
        const lap = ownR.lap, L = lap.length, tr = new Tracker(ownR, {joined: true});
        let now = 0, maxErr = 0, laps = [], hints = 0, off = 0;
        for (let u = 0; u < 2.3 * L; u += 2000) {
            const dist = u % L, p = pointAt(lap, dist), j = Math.min(p.i + 1, lap.t.length - 1);
            const f = (dist - lap.d[p.i]) / ((lap.d[j] - lap.d[p.i]) || 1);
            let tb = lap.t[j]; if (tb - lap.t[p.i] > 0.5) tb -= 1; else if (lap.t[p.i] - tb > 0.5) tb += 1;
            const t = lap.t[p.i] + f * (tb - lap.t[p.i]);
            const state = {roadId: lap.road[p.i], roadTime: ((t % 1) + 1) % 1, forward: lap.fwd[p.i], x: p.x, z: p.z, speed: 36, distance: Math.round(u / 100)};
            const s = tr.update(state, now += 2000);
            if (s.u == null || s.offRoute) { off++; continue; }
            maxErr = Math.max(maxErr, Math.abs(s.u - u));
            if (laps.at(-1) !== s.lap) laps.push(s.lap);
            const g = guide(routes, ownR, state, s);
            if (g && g.kind === 'turn') hints++;
        }
        console.log(`Eigene Route (nach ${route.name}): ${(L / 1e5).toFixed(2)} km, Runden ${laps.join(' -> ')}, größte Abweichung ${(maxErr / 100).toFixed(1)} m, abseits ${off}×, Abbiegehinweise ${hints}×`);
        check(laps.join() === '1,2,3' && maxErr < 3000 && off <= 3, 'Eigene Route: Positionsbestimmung stimmt nicht');
        check(hints > 0, 'Eigene Route: keine Abbiegehinweise');
        // Mitten in der Runde: erst nach etwa einer Minute auf der Route einrasten (sonst zum Start führen)
        const tr3 = new Tracker(ownR, {joined: true});
        let first = null;
        for (let k = 0; k < 80 && first == null; k++) {
            const p = pointAt(lap, L / 2 + k * 1000);
            const s = tr3.update({roadId: lap.road[p.i], roadTime: lap.t[p.i], forward: lap.fwd[p.i], speed: 36, distance: 500 + k * 10}, 5000 + k * 2000); // Abfrage alle 2 s
            if (s.u != null) first = k;
        }
        console.log(`Eigene Route, Einstieg in der Mitte: eingerastet nach ${first * 2} s`);
        check(first != null && first * 2 >= 55 && first * 2 <= 65, 'Eigene Route: Einstieg mitten in der Runde nicht nach etwa 1 min', `${first == null ? 'nie' : first * 2 + ' s'}`);
    }
    }
}

// Abbiegerichtung aus Zwifts Kreuzungstabelle (zwei Stellen einer echten Fahrt in Watopia, an denen
// die Richtung aus dem Winkel falsch war): Gabelung 149 → 153 und Kreisel 174 → 171 sind beide rechts.
{
    const {worldRoads, sampleRoad} = await import('../src/worldroads.mjs');
    const {markerTurn} = await import('../src/offers.mjs');
    const wr = worldRoads(1);
    if (wr && wr.markers?.length) {
        const L = id => sampleRoad(wr.byId.get(id), 2000).length;
        const a = markerTurn(wr, 149, 0.4224, false, 153, L(149)), b = markerTurn(wr, 174, 0.7518, false, 171, L(174));
        console.log(`Abbiegerichtung Gabelung Radio Tower: ${a}, Kreisel Jungle Ruins: ${b}`);
        check(a === 'rechts' && b === 'rechts', 'Abbiegerichtung aus Zwifts Kreuzungstabelle falsch');
    } else console.log('Abbiegerichtung: Zwifts Straßennetz nicht verfügbar, übersprungen');
}
console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
