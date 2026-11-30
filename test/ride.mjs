// Prüft den Fahrt-Zustand des Servers an einer echten Mitschrift (22.11.2026, eigene Route „Cruising“):
// Route wählen, Einrasten, Automatik, kurzer Aussetzer, Fahrt beendet, Wiedereinrasten, Abwählen,
// Zwift wählt eine Route, neue Welt, Sportwechsel, Löschen der gewählten Route.
// Aufruf: node test/ride.mjs
import path from 'node:path';
import {ROOT, ownId, readRows, startReplay, checker} from './replay.mjs';

const FIXTURE = path.join(ROOT, 'test', 'daten', 'fahrt-cruising.jsonl');
const rows = readRows(FIXTURE);
const zwiftRouteId = rows.find(r => r.state?.routeId)?.state.routeId;
const {check, abort, report} = checker('Fahrt-Zustand');
const km = u => u == null ? 'null' : (u / 1e5).toFixed(2) + ' km';

let srv = null;
try {
    srv = await startReplay(FIXTURE, 8799);
    const {call, step} = srv;
    let pos = 0;
    const stepTo = async idx => { const r = await step(idx - pos); pos = r.pos; return r; };
    const gapIdx = rows.findIndex(r => r.note === 'echter Aussetzer');
    const endIdx = rows.findIndex(r => r.note?.startsWith('drei'));

    // 1. Eigene Route wählen, mitten auf der Runde einsteigen
    const sel = await call('/api/select', {own: ownId});
    check(sel.ok, 'eigene Route wählbar', JSON.stringify(sel));
    let r = await stepTo(gapIdx - 1);
    check(r.status.route?.name === 'Cruising' && r.status.route?.own, 'Navi zeigt die gewählte eigene Route', r.status.route?.name);
    check(r.status.track?.u != null && !r.status.track.offRoute, 'vor dem Aussetzer eingerastet', km(r.status.track?.u));

    // 2. Automatik an
    const on = await call('/api/steer', {auto: true});
    check(on.ok && on.on, 'Automatik einschaltbar');
    r = await stepTo(gapIdx);
    check(r.status.auto?.on === true, 'Automatik an und zuständig', JSON.stringify(r.status.auto));
    const u0 = r.status.track?.u, lap0 = r.status.track?.lap;

    // 3. Ein Aussetzer („nicht in der Welt“): alles bleibt stehen
    r = await stepTo(gapIdx + 1);
    check(r.status.riding === true, 'Aussetzer: fährt weiter');
    check(r.status.track?.u === u0, 'Aussetzer: Fortschritt bleibt', `${km(u0)} → ${km(r.status.track?.u)}`);
    check(r.status.auto?.on === true, 'Aussetzer: Automatik bleibt an');
    r = await stepTo(gapIdx + 2);
    const du = (r.status.track?.u ?? -1e9) - u0;
    check(du >= 0 && du < 30000, 'nach dem Aussetzer nahtlos weiter (kein Neueinrasten)', `+${(du / 100).toFixed(0)} m`);
    check(r.status.track?.lap === lap0, 'Runde bleibt', `${lap0} → ${r.status.track?.lap}`);
    check(r.status.auto?.on === true, 'Automatik nach dem Aussetzer an');

    // 4. Drei Aussetzer in Folge: Fahrt beendet
    r = await stepTo(endIdx + 2);
    check(r.status.riding === true, 'zwei Aussetzer: noch überbrückt');
    r = await stepTo(endIdx + 3);
    check(r.status.riding === false, 'drei Aussetzer: Fahrt beendet');
    check(r.manual != null, 'Fahrt beendet: Route bleibt gewählt');
    // Nicht in der Welt (z. B. vor der Fahrt): Die Karte zeigt die im Navi gewählte Route, nicht Zwifts letzte
    check(r.status.route?.name === 'Cruising' && r.status.route?.own,
        'nicht in der Welt: Karte zeigt die gewählte eigene Route', r.status.route?.name);
    // … und eine neue Wahl gleich, ohne auf die nächste Abfrage zu warten
    await call('/api/select', {hash: null});
    let st = await call('/api/status', undefined, 'GET');
    check(!st.route?.own, 'nicht in der Welt: Abwählen sofort sichtbar', st.route?.name);
    await call('/api/select', {own: ownId});
    st = await call('/api/status', undefined, 'GET');
    check(st.route?.name === 'Cruising', 'nicht in der Welt: Wahl im Planer sofort sichtbar', st.route?.name);

    // 5. Wieder da: neu einrasten (eigene Route mitten auf der Runde wartet erst)
    r = await stepTo(endIdx + 4);
    check(r.status.riding === true, 'wieder in der Welt');
    check(r.status.track?.u == null, 'nach Fahrtende neu einrasten', km(r.status.track?.u));
    check(r.status.auto?.armed === true && r.status.auto?.can === true && !r.status.auto?.on, 'beim Einrasten: Automatik eingeschaltet und wartet (Karte pulsiert)', JSON.stringify(r.status.auto));
    const again = await call('/api/select', {own: ownId});
    check(again.already === true, 'dieselbe Route nochmal wählen: „schon gewählt“');
    let locked = false;
    for (let i = 0; i < 80 && !locked; i++) { r = await stepTo(pos + 1); locked = r.status.track?.u != null; }
    check(locked, 'wieder eingerastet');
    check(r.status.auto?.on === true && !r.status.auto?.armed, 'Automatik nach dem Wiedereinrasten wieder zuständig', JSON.stringify(r.status.auto));

    // 6. Zwift lädt eine neue Welt: neu einrasten
    await call('/api/nachspielen', {logLine: 'GAME_LoadLevel'});
    r = await stepTo(pos + 1);
    check(r.status.track?.u == null, 'neue Welt: Spur verworfen', km(r.status.track?.u));
    check(r.manual != null, 'neue Welt: eigene Route bleibt gewählt');

    // 7. Zwift meldet eine Route: eigene Route bleibt, eine im Navi gewählte Zwift-Route nicht
    r = await call('/api/nachspielen', {logLine: `RouteComputer route-set routeHash=${zwiftRouteId} worldId=1 route=Test`});
    check(r.manual != null && r.manual >= 1e10, 'Zwift wählt Route: eigene Route bleibt gewählt');
    const z = await call('/api/select', {hash: zwiftRouteId});
    check(z.ok, 'Zwift-Route im Navi wählbar');
    r = await call('/api/nachspielen', {logLine: 'RouteComputer route-set routeHash=1 worldId=1 route=Andere'});
    check(r.manual == null, 'Zwift wählt andere Route: im Navi gewählte Zwift-Route abgewählt', String(r.manual));

    // 8. Abwählen
    await call('/api/select', {own: ownId});
    await call('/api/select', {hash: null});
    r = await stepTo(pos + 1);
    check(r.manual == null && !r.status.route?.own, 'abgewählt: keine eigene Route mehr', r.status.route?.name);
    check(!r.status.auto?.on, 'abgewählt: Automatik nicht zuständig');

    // 9. Sportwechsel: alles zurück
    await call('/api/select', {own: ownId});
    await call('/api/steer', {auto: true});
    await call('/api/settings', {sport: 'run'});
    r = await stepTo(pos + 1);
    check(r.manual == null, 'Sportwechsel: Navi-Route abgewählt');
    check(!r.status.auto?.on, 'Sportwechsel: Automatik aus');
    await call('/api/settings', {sport: 'ride'});

    // Darstellung: gilt für alle Geräte, unbekannte Werte bleiben ohne Wirkung
    const th = await call('/api/settings', {theme: 'dark'});
    check(th.theme === 'dark', 'Darstellung dunkel einstellbar', JSON.stringify(th));
    const bad = await call('/api/settings', {theme: 'lila'});
    check(bad.theme === 'dark', 'unbekannte Darstellung ignoriert', bad.theme);
    r = await stepTo(pos + 1);
    check(r.status.theme === 'dark', 'Darstellung im Status für alle Geräte', r.status.theme);
    await call('/api/settings', {theme: 'light'});

    // 10. Gewählte eigene Route löschen
    await call('/api/select', {own: ownId});
    await call(`/api/own/${ownId}`, undefined, 'DELETE');
    r = await stepTo(pos + 1);
    check(r.manual == null, 'gelöschte Route ist abgewählt', String(r.manual));

    check(Array.isArray(r.sent), 'Ersatz-Steuerung statt echter Tasten');
} catch (e) {
    abort(e);
} finally {
    srv?.stop();
}
report();
