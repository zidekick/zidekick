// Automatisch abbiegen auf einer im Navi gewählten Route.
// Zwift folgt an jeder Kreuzung seiner eigenen Route. Fährt man eine andere (im Navi gewählte)
// Route, muss man an jeder Kreuzung, an der Zwift eine Wahl anbietet, die Richtung der Navi-Route
// vormerken. Das übernimmt diese Automatik, wenn sie eingeschaltet ist:
//   1. Zwifts Log meldet das Abbiegefenster und die angebotenen Richtungen von links nach rechts
//      (z. B. ['left_turn', 'straight']).
//   2. Aus Zwifts Kreuzungstabelle (road.xml) kommt die Kreuzung an der aktuellen Stelle mit allen
//      Möglichkeiten. Welche davon die Navi-Route nimmt, zeigt ihr weiterer Verlauf.
//   3. Die Möglichkeiten stehen in der Tabelle schon von links nach rechts, wie Zwift sie anbietet,
//      und werden so mit Zwifts Angebot abgeglichen. ← wählt die linke, → die rechte Richtung.
//   4. Nach dem Tastendruck meldet Zwift im Log, was es vorgemerkt hat; das wird geprüft.
// Bei drei Möglichkeiten und "geradeaus" geht es schrittweise: ←, dann nach Zwifts Meldung im Log
// so lange Richtung Mitte, bis Zwift "geradeaus" vorgemerkt hat (höchstens drei Tastendrücke).
import {pointAt} from './tracker.mjs';
import {roadAt, sampleRoad, rideable} from './worldroads.mjs';
import {tx, word} from './i18n.mjs';

const mod1 = v => ((v % 1) + 1) % 1;
const LOOK = 60000;          // Kreuzung höchstens 600 m voraus suchen
const LAG = 15000;           // so weit (150 m) darf die Lage auf der Route hinter der eigenen Straße herhängen
const TURN_WORD = {left_turn: 'links', straight: 'geradeaus', right_turn: 'rechts'};
const KIND_ZT = {263: 'left_turn', 265: 'straight', 262: 'right_turn'}; // Zwifts Abbiegeart in road.xml

const lens = new WeakMap();
function roadLen(rd) { let L = lens.get(rd); if (L == null) { L = sampleRoad(rd, 2000).length || 1; lens.set(rd, L); } return L; }

// Weg auf der Straße von a nach b in Fahrtrichtung, als Anteil der Straße (oder null)
function ahead(rd, a, b, fwd) {
    let d = fwd ? b - a : a - b;
    if (d < -1e-6) { if (!rd.looped) return null; d += 1; }
    return d;
}

// Punkte der Navi-Route ab der eigenen Stelle: [{road, t}] alle 5 m bis `max` cm
function routeAhead(route, track, max) {
    const L0 = route.leadin ? route.leadin.length : 0, L = route.lap.length;
    const onLead = route.leadin && track.u < L0;
    const tr0 = onLead ? route.leadin : route.lap, pos = onLead ? track.u : (track.lapPos ?? 0);
    const out = [];
    for (let s = 0; s <= max; s += 500) {
        let tr = tr0, d = pos + s;
        if (onLead && d > tr0.length) { tr = route.lap; d = Math.min(L, d - tr0.length); }
        else if (!onLead && route.loop) d %= L;
        else d = Math.min(tr.length, d);
        const p = pointAt(tr, d);
        out.push({road: tr.road[p.i], t: mod1(tr.t[p.i])});
    }
    return out;
}

// Kreuzungsmarke an der aktuellen Stelle (im Fenster oder kurz davor)
function findMarker(wr, state) {
    const rd = wr.byId.get(state.roadId);
    if (!rd || !wr.markers) return null;
    const rt = mod1(state.roadTime), fwd = !!state.forward, L = roadLen(rd);
    let best = null;
    for (const m of wr.markers) {
        if (m.road !== state.roadId || m.fwd !== fwd) continue;
        const inside = rt >= m.win[0] - 1e-4 && rt <= m.win[1] + 1e-4;
        const sw = fwd ? m.win[1] : m.win[0]; // Stelle der Entscheidung
        const f = ahead(rd, rt, sw, fwd);
        if (f == null) continue;
        const dist = f * L;
        if (!inside && dist > LOOK) continue;
        if (best && dist >= best.dist) continue;
        // Nur Möglichkeiten, die der eigene Sport fahren darf: Abzweigungen auf reine Laufwege (Watopia
        // „Run Path“, „May Field“) bietet Zwift auf dem Rad nicht an. Bleibt keine Wahl, ist es für diesen
        // Sport keine Kreuzung (Fahrt auf „Quick“ vom 11.12.2026: Automatik drückte dort ins Leere).
        const opts = m.opts.filter(o => { const t = wr.byId.get(o.to); return !t || rideable(t); });
        if (opts.length < 2) continue;
        best = {m: opts.length === m.opts.length ? m : {...m, opts}, dist, sw, rd, L};
    }
    return best;
}

// Richtung einer Möglichkeit an der Kreuzung (Winkel, > 0 rechts)
function optionAngle(wr, k, o) {
    const {rd, sw, L, m} = k, fwd = m.fwd;
    const P = roadAt(rd, sw), B = roadAt(rd, mod1(sw + (fwd ? -3000 : 3000) / L));
    const vin = [P.x - B.x, P.z - B.z];
    let Q;
    if (o.at == null || o.to === m.road) Q = roadAt(rd, mod1(sw + (fwd ? 4000 : -4000) / L));
    else {
        const tg = wr.byId.get(o.to);
        if (!tg || o.toAt == null) return null;
        const Lt = roadLen(tg);
        const S = roadAt(tg, o.toAt);
        Q = roadAt(tg, mod1(o.toAt + (o.toFwd ? 4000 : -4000) / Lt));
        Q = {x: Q.x - S.x + P.x, z: Q.z - S.z + P.z}; // Richtung ab der Kreuzung
    }
    const v = [Q.x - P.x, Q.z - P.z];
    return Math.atan2(vin[0] * v[1] - vin[1] * v[0], vin[0] * v[0] + vin[1] * v[1]);
}

// Was ist an der aktuellen Kreuzung zu drücken?
// zt: Zwifts angebotene Richtungen von links nach rechts. Ergebnis:
//   {key: 'left'|'right', want: 'links'|'geradeaus'|'rechts', label} oder {key: null, reason}
export function decideTurn(wr, route, state, track, zt) {
    if (!wr || !route || !track || track.u == null || track.offRoute) return {key: null, reason: tx('Nicht auf der gewählten Route.', 'Not on the chosen route.')};
    if (!zt || zt.length < 2) return {key: null, reason: null};
    const k = findMarker(wr, state);
    if (!k) return {key: null, reason: tx('Kreuzung nicht in Zwifts Tabelle gefunden – bitte selbst wählen.', 'Junction not found in Zwift’s table – please choose yourself.')};
    // Welche Möglichkeit nimmt die Navi-Route?
    let pts = routeAhead(route, track, k.dist + 30000 + LAG);
    // Gleich nach einem Straßenwechsel hängt die Lage auf der Route noch auf der alten Straße: ab der
    // Stelle schauen, an der die Route die eigene Straße nahe der eigenen Position erreicht (Fahrt vom
    // 13.12.2026, zwei Kreuzungen vor dem Epic KOM „unklar“).
    if (pts[0].road !== k.m.road) {
        const rt = mod1(state.roadTime);
        const j = pts.findIndex((p, i) => i * 500 <= LAG && p.road === k.m.road && Math.min(mod1(p.t - rt), mod1(rt - p.t)) * k.L < LAG);
        if (j > 0) pts = pts.slice(j);
    }
    let opt = null;
    // Hat die Route die Entscheidungsstelle schon überquert? Erst danach zählen Punkte auf derselben
    // Straße als „weiter auf der Straße“. Sonst lägen auf einer kurzen Ringstraße (Kreisverkehr bei
    // Jungle Ruins, 223 m) die Punkte vor der Ausfahrt rechnerisch fast eine Runde „hinter“ ihr, und
    // die Automatik bliebe im Kreis (Fahrt vom 20.11.2026). Startet man knapp hinter der Stelle, gilt
    // sie als überquert.
    const back = ahead(k.rd, k.sw, pts[0].t, k.m.fwd);
    let passed = back != null && back * k.L < 300;
    for (let i = 1; i < pts.length && !opt; i++) {
        const p = pts[i], q = pts[i - 1];
        if (p.road !== k.m.road) {
            const cand = k.m.opts.filter(o => o.to === p.road && o.to !== k.m.road);
            if (cand.length) opt = cand[0];
            // Im Kreisel, die Ausfahrt der Route kommt erst später: im Kreis bleiben (Kreisel-Fahrt vom
            // 20.11.2026, Ausfahrt verpasst und noch eine Runde im Kreisel)
            else if (k.rd.looped && pts[0].road === k.m.road) opt = k.m.opts.find(o => o.at == null || o.to === k.m.road) || null;
            break;
        }
        if (!passed && q.road === k.m.road) {
            const step = ahead(k.rd, q.t, p.t, k.m.fwd), toSw = ahead(k.rd, q.t, k.sw, k.m.fwd);
            passed = step != null && step < 0.5 && toSw != null && toSw <= step;
        }
        if (!passed) continue;
        // auf derselben Straße über die Entscheidungsstelle hinaus: weiter auf der Straße
        const f = ahead(k.rd, k.sw, p.t, k.m.fwd);
        if (f != null && f * k.L > 1500 && f * k.L < 20000) opt = k.m.opts.find(o => o.at == null || o.to === k.m.road) || null;
    }
    if (!opt) return {key: null, reason: tx('Weg der Route an dieser Kreuzung unklar – bitte selbst wählen.', 'Route’s way at this junction unclear – please choose yourself.')};
    return keyFor(wr, k, opt, zt);
}

// Auf dem Weg zur Route (Anfahrt zum Start einer eigenen Route oder zurück, wenn man sie verlassen
// hat): Welche Möglichkeit nimmt der angezeigte Weg an der aktuellen Kreuzung?
// way: Straßenstücke ab der eigenen Stelle (siehe guideFull in offers.mjs). Ergebnis wie decideTurn.
// {key: null, reason: null}: an dieser Kreuzung nichts zu tun (Weg erreicht die Route schon davor).
export function decideWay(wr, state, way, zt) {
    if (!zt || zt.length < 2) return {key: null, reason: null};
    const w = wayOption(wr, state, way);
    return w.opt ? keyFor(wr, w.k, w.opt, zt) : w;
}

// Möglichkeit der nächsten Kreuzung, die der Weg zur Route nimmt: {opt, k, id} (id: Nummer der
// Möglichkeit, zum Vergleich zwischen Messungen) oder {key: null, reason}. Geht auch schon vor dem
// Abbiegefenster (Kreuzung bis 600 m voraus).
export function wayOption(wr, state, way) {
    if (!wr || !way || !way.pieces?.length) return {key: null, reason: tx('Kein Weg zur Route.', 'No way to the route.')};
    const k = findMarker(wr, state);
    if (!k) return {key: null, reason: tx('Kreuzung nicht in Zwifts Tabelle gefunden – bitte selbst wählen.', 'Junction not found in Zwift’s table – please choose yourself.')};
    const p0 = way.pieces[0], p1 = way.pieces[1];
    const unclear = {key: null, reason: tx('Weg zur Route an dieser Kreuzung unklar – bitte selbst wählen.', 'Way to the route at this junction unclear – please choose yourself.')};
    if (p0.road !== k.m.road || p0.fwd !== k.m.fwd) return unclear;
    const fwd = k.m.fwd;
    // Wo verlässt der Weg die Straße (bzw. endet er), gemessen ab der Entscheidungsstelle?
    const after = ahead(k.rd, k.sw, p0.b, fwd), before = ahead(k.rd, p0.b, k.sw, fwd);
    const pastSw = after != null && after < 0.5 ? after * k.L : null;    // Ende hinter der Stelle (cm)
    const toSw = before != null && before < 0.5 ? before * k.L : null;   // Ende vor der Stelle (cm)
    let opt = null;
    if (p1) {
        // Abzweigung nahe der Entscheidungsstelle (Zwifts Übergang liegt meist kurz dahinter)
        const near = (pastSw != null && pastSw <= 10000) || (toSw != null && toSw <= 3000);
        if (near) opt = k.m.opts.find(o => o.to === p1.road && o.to !== k.m.road) || null;
        else if (pastSw != null) opt = k.m.opts.find(o => o.at == null || o.to === k.m.road) || null;
        else return unclear; // biegt vor der Kreuzung ab: passt nicht zu dieser Kreuzung
    } else {
        // Weg endet auf dieser Straße: liegt die Route vor der Kreuzung, ist hier nichts zu tun
        if (pastSw == null || pastSw < 1500) return {key: null, reason: null};
        opt = k.m.opts.find(o => o.at == null || o.to === k.m.road) || null;
    }
    if (!opt) return unclear;
    return {opt, k, id: k.m.opts.indexOf(opt)};
}

// Möglichkeiten von links nach rechts: nach Abbiegeart, wenn jede eine eigene bekannte hat, sonst wie in der Tabelle
const KIND_RANK = {263: 0, 265: 1, 262: 2};
export function byKind(opts) {
    const r = opts.map(o => KIND_RANK[o.kind]);
    if (r.some(x => x == null) || new Set(r).size < r.length) return opts;
    return opts.map((o, i) => [o, r[i]]).sort((a, b) => a[1] - b[1]).map(a => a[0]);
}

// Taste für Möglichkeit opt an der Kreuzung k bei Zwifts Angebot zt
function keyFor(wr, k, opt, zt) {
    // Die Möglichkeiten stehen in Zwifts Tabelle meist schon von links nach rechts (siehe worldroads.mjs),
    // aber nicht überall: In Frankreich steht an der Abzweigung Ventoux/Balloon Field „geradeaus“ vor
    // „links“, und das Navi drückte ← statt geradeaus (Fahrt vom 25.11.2026; so 11 Kreuzungen in
    // Watopia und Frankreich). Haben alle Möglichkeiten eine eigene bekannte Abbiegeart, gilt darum
    // deren Reihenfolge (links, geradeaus, rechts).
    const opts = byKind(k.m.opts);
    let idx;
    if (opts.length === zt.length) idx = opts.indexOf(opt);
    else {
        // Anzahl passt nicht: nach Zwifts Abbiegeart zuordnen, ohne sie nach dem Winkel
        const a = optionAngle(wr, k, opt), deg = a == null ? 0 : a * 180 / Math.PI;
        const cat = KIND_ZT[opt.kind] || (deg < -25 ? 'left_turn' : deg > 25 ? 'right_turn' : 'straight');
        idx = zt.indexOf(cat);
        if (idx < 0) idx = cat === 'left_turn' ? 0 : cat === 'right_turn' ? zt.length - 1 : -1;
    }
    if (idx < 0) return {key: null, reason: tx('Richtung passt nicht zu Zwifts Angebot – bitte selbst wählen.', 'Direction doesn’t match Zwift’s options – please choose yourself.')};
    const want = TURN_WORD[zt[idx]], label = opt.label || '';
    if (idx === 0) return {key: 'left', want, label};
    if (idx === zt.length - 1) return {key: 'right', want, label};
    // Mitte (z. B. geradeaus von drei): Jede Taste verschiebt Zwifts Auswahl um eine Stelle, am Rand
    // bleibt sie stehen, und Zwift meldet jede Auswahl im Log (Fahrt vom 20.11.2026). Also erst ←, dann
    // so lange in Richtung Mitte, bis Zwift „want“ vormerkt (siehe nextKey).
    return {key: 'left', want, label, middle: true};
}

// Nächste Taste auf dem Weg zur gewünschten Richtung, nachdem Zwift `queued` vorgemerkt hat;
// null = angekommen oder nicht weiter möglich.
const ORDER = ['links', 'geradeaus', 'rechts'];
export function nextKey(queued, want) {
    const a = ORDER.indexOf(queued), b = ORDER.indexOf(want);
    if (a < 0 || b < 0 || a === b) return null;
    return a < b ? 'right' : 'left';
}

// Kreuzung an der aktuellen Stelle aus Zwifts Kreuzungstabelle:
//   key: Kennung der Kreuzung (damit jede nur einmal behandelt wird),
//   zt: nur innerhalb ihres Fensters die Möglichkeiten von links nach rechts als Platzhalter
//       (2 → links/rechts, 3 → links/geradeaus/rechts), sonst leer.
// Ersatz, wenn Zwifts Log kein Abbiegefenster meldet (kam z. B. in Paris vor).
export function junctionAt(wr, state) {
    const k = wr && findMarker(wr, state);
    if (!k) return null;
    const key = `${k.m.road}|${k.m.fwd}|${k.m.id}|${k.m.win[0]}`;
    const rt = mod1(state.roadTime), n = k.m.opts.length;
    const inside = rt >= k.m.win[0] && rt <= k.m.win[1];
    const zt = !inside ? [] : n === 2 ? ['left_turn', 'right_turn'] : n === 3 ? ['left_turn', 'straight', 'right_turn'] : [];
    return {key, zt};
}

// Für die Demo: Zwifts Angebot an der aktuellen Stelle nachbilden (ohne Log)
export function simulatedTurns(wr, state) {
    const k = wr && findMarker(wr, state);
    if (!k) return [];
    const rt = mod1(state.roadTime);
    if (!(rt >= k.m.win[0] && rt <= k.m.win[1])) return [];
    const cats = k.m.opts.map(o => { if (KIND_ZT[o.kind]) return KIND_ZT[o.kind]; const a = optionAngle(wr, k, o); if (a == null) return null; const d = a * 180 / Math.PI; return d < -25 ? 'left_turn' : d > 25 ? 'right_turn' : 'straight'; })
        .filter(Boolean);
    const order = ['left_turn', 'straight', 'right_turn'];
    return [...new Set(cats)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
