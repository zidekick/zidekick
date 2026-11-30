// Ordnet die Live-Position der gewählten Route zu und zählt Runden.
// "u" ist die abgerollte Strecke in cm: erst Anfahrt (Lead-in), dann Runde für Runde.

const BACK_TOLERANCE = 15000;   // 150 m rückwärts gelten noch als "gleiche Stelle"
const OFF_ROUTE_XY = 15000;     // weiter als 150 m neben der Strecke: nicht auf der Route
const OWN_START_ZONE = 50000;   // eigene Route: Einrasten in den ersten 500 m
const RESUME_SLACK = 50000;     // eigene Route verlassen: Wiedereinstieg bis 500 m weiter weg, als man seither gefahren ist
const OWN_JOIN_MS = 60000;      // … oder nach 1 min auf der Route (Zeit, nicht Messungen: bei 2 s
                                //    Abfragetakt waren 60 Messungen 2 min, man war an Abzweigungen vorbei)

// Alle Stellen eines Tracks, die zu Straße + Straßenposition passen.
// "forward" ist die Fahrtrichtung auf der Straße: Viele Routen befahren dieselbe Straße später
// noch einmal in Gegenrichtung, diese Stellen dürfen nicht als Treffer gelten.
export function roadMatches(track, roadId, rt, forward) {
    const out = [];
    if (roadId == null || rt == null) return out;
    const {road, t, seg, d} = track;
    for (let i = 0; i < t.length - 1; i++) {
        if (road[i] !== roadId || seg[i] !== seg[i + 1]) continue;
        const a = t[i];
        let b = t[i + 1];
        if (b - a > 0.5) b -= 1; else if (a - b > 0.5) b += 1; // Sprung über 0/1 bei Rundstraßen
        if (forward != null && (b > a) !== forward) continue;
        for (const v of [rt, rt + 1, rt - 1]) {
            if ((v - a) * (v - b) <= 1e-14 && a !== b) { // winzige Toleranz: Rundung genau auf einem Punkt
                out.push(d[i] + Math.max(0, Math.min(1, (v - a) / (b - a))) * (d[i + 1] - d[i]));
                break;
            }
        }
    }
    return out;
}

// Nächstgelegene Stellen eines Tracks zu einer Weltkoordinate (Ersatzverfahren).
function xyMatches(track, px, pz) {
    const out = [];
    if (px == null || pz == null) return out;
    const {x, z, d} = track;
    let prev = Infinity, prevPrev = Infinity, prevD = 0;
    for (let i = 0; i < x.length; i++) {
        const dist = Math.hypot(x[i] - px, z[i] - pz);
        if (prev < prevPrev && prev <= dist && prev < OFF_ROUTE_XY / 3) out.push({d: prevD, err: prev});
        prevPrev = prev; prev = dist; prevD = d[i];
    }
    if (prev < prevPrev && prev < OFF_ROUTE_XY / 3) out.push({d: prevD, err: prev});
    return out;
}

export function pointAt(track, dist) {
    const {d, x, y, z} = track;
    let lo = 0, hi = d.length - 1;
    if (dist <= 0) return {x: x[0], y: y[0], z: z[0], i: 0};
    if (dist >= d[hi]) return {x: x[hi], y: y[hi], z: z[hi], i: hi};
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (d[m] <= dist) lo = m; else hi = m; }
    const f = (dist - d[lo]) / (d[hi] - d[lo] || 1);
    return {x: x[lo] + f * (x[hi] - x[lo]), y: y[lo] + f * (y[hi] - y[lo]), z: z[lo] + f * (z[hi] - z[lo]), i: lo};
}

export class Tracker {
    // joined: Route wurde unterwegs gewählt (nicht in Zwift am Start), man steigt irgendwo ein
    constructor(route, {joined = false} = {}) {
        this.route = route;
        this.joined = joined;
        this.L0 = route.leadin ? route.leadin.length : 0;
        this.L = route.lap.length;
        this.u = null;
        this.misses = 0;
        this.lastTs = 0;
        this.method = null;
    }

    // Kandidaten als abgerollte Positionen >= minU.
    _candidates(state, minU) {
        const {route, L0, L} = this;
        const out = [];
        const add = (fromRoad, fromXY, base, repeat) => {
            const list = fromRoad.length ? fromRoad.map(d => ({d, err: 0, how: 'road'}))
                : fromXY.map(m => ({...m, how: 'xy'}));
            for (const c of list) {
                let u = base + c.d;
                if (repeat && u < minU) u += Math.ceil((minU - u) / L) * L;
                if (u >= minU) out.push({u, how: c.how, err: c.err});
            }
        };
        const haveRoad = state.roadId != null && state.roadTime != null;
        // Koordinaten dienen nur als Ersatz, wenn die Straßenangabe fehlt: Sie kennen keine Fahrtrichtung.
        if (route.leadin) {
            add(haveRoad ? roadMatches(route.leadin, state.roadId, state.roadTime, state.forward) : [],
                haveRoad ? [] : xyMatches(route.leadin, state.x, state.z), 0, false);
        }
        add(haveRoad ? roadMatches(route.lap, state.roadId, state.roadTime, state.forward) : [],
            haveRoad ? [] : xyMatches(route.lap, state.x, state.z), L0, route.loop);
        return out.sort((a, b) => a.u - b.u);
    }

    // Nächstgelegener Streckenpunkt im Fenster [fromU, toU] der abgerollten Strecke.
    _xyWindow(state, fromU, toU) {
        if (state.x == null || state.z == null) return null;
        const {route, L0, L} = this;
        let best = null;
        const scan = (track, base) => {
            const {x, z, d} = track;
            for (let i = 0; i < d.length; i++) {
                const u = base + d[i];
                if (u < fromU || u > toU) continue;
                const err = Math.hypot(x[i] - state.x, z[i] - state.z);
                if (!best || err < best.err) best = {u, err, how: 'xy'};
            }
        };
        if (route.leadin && fromU < L0) scan(route.leadin, 0);
        const k0 = Math.max(0, Math.floor((fromU - L0) / L));
        const k1 = route.loop ? Math.max(0, Math.floor((toU - L0) / L)) : 0;
        for (let k = k0; k <= k1; k++) scan(route.lap, L0 + k * L);
        return best && best.err < OFF_ROUTE_XY / 3 ? best : null;
    }

    update(state, now = Date.now()) {
        const {L0, L} = this;
        const dt = this.lastTs ? Math.max(0.2, (now - this.lastTs) / 1000) : 2;
        this.lastTs = now;
        const speedCm = (state.speed || 0) / 3.6 * 100; // km/h -> cm/s
        let chosen = null;
        // Einrasten über die ganze Route (beim Start und nach einem Sprung).
        const lock = () => {
            const cands = this._candidates(state, 0);
            if (!cands.length) return null;
            // Kurz nach dem Start gilt die früheste passende Stelle. Beim Einstieg mitten in der
            // Fahrt hilft Zwifts Checkpoint-Zähler bei Strecken, die eine Stelle mehrfach passieren.
            let hint = null;
            const low = this.route.low;
            if ((state.distance || 0) > 300 && state.routeCheckpointIndex > 0 && low && state.routeCheckpointIndex < low.d.length) {
                hint = L0 + low.d[state.routeCheckpointIndex] / (low.length || 1) * L;
            }
            return hint == null ? cands[0]
                : cands.reduce((a, b) => Math.abs(b.u - hint) < Math.abs(a.u - hint) ? b : a);
        };
        if (this.u == null) {
            chosen = lock();
            // Eigene Route: erst am Start einrasten (das Navi führt dorthin), damit eine Anfahrt, die
            // die Route unterwegs kreuzt, nicht mitten in der Runde beginnt. Fährt man aber eine
            // Minute lang auf der Route, gilt das als bewusster Einstieg mitten darin.
            if (chosen && this.route.own && chosen.u > L0 + OWN_START_ZONE) {
                const start = this._candidates(state, 0).find(c => c.u <= L0 + OWN_START_ZONE);
                if (start) chosen = start;
                else {
                    if (this.ownSince == null) this.ownSince = now;
                    if (now - this.ownSince < OWN_JOIN_MS) chosen = null;
                }
            } else if (!chosen) this.ownSince = null;
        } else if (state.distance != null && state.distance < 300 && this.u > L0 + 100000 && (this.ticks = (this.ticks || 0) + 1) < 90) {
            chosen = lock(); // Aktivität gerade erst begonnen, Anzeige steht aber weit hinten: neu einrasten
        } else {
            const cands = this._candidates(state, this.u - BACK_TOLERANCE);
            const maxJump = Math.max(30000, speedCm * dt * 3 + 20000);
            const haveRoad = state.roadId != null && state.roadTime != null;
            const near = cands.find(c => c.how === 'road' && c.u - this.u <= maxJump)
                || (haveRoad ? null : this._xyWindow(state, this.u - BACK_TOLERANCE, this.u + maxJump));
            if (near) {
                chosen = near;
            } else {
                // Ganz von der Route herunter (keine Straße der Route)? Sonst lag nur das Einrasten daneben,
                // z. B. bei einer Route, die dieselbe Straße zweimal befährt (Fahrt „Cruising“, 22.11.2026).
                if (haveRoad && !this._candidates(state, 0).length) this.leftRoute = true;
                if (++this.misses >= 3) {
                    // z. B. nach Teleport oder falschem Einrasten: neu suchen
                    chosen = this.route.own && this.leftRoute ? this._ownRelock(state, now) : lock();
                }
            }
        }
        if (chosen) {
            const firstLock = this.u == null, prevU = this.u;
            this.misses = 0;
            this.relock = null;
            this.leftRoute = false;
            this.goodDist = state.distance;
            this.method = chosen.how;
            // Nicht-Rundkurse enden am Ziel.
            this.u = this.route.loop ? chosen.u : Math.min(chosen.u, L0 + L);
            this.offRoute = false;
            // Bei freier Fahrt startet man kurz vor dem Rundenstart, also auf den letzten Metern
            // der Runde. Das ist die Anfahrt und noch keine gefahrene Runde.
            if (firstLock && this.route.loop && state.distance != null && state.distance < 300
                && this.u >= L0 && this.u < L0 + L && L - (this.u - L0) < 200000) {
                this.preLap = true;
            }
            // Von Hand gewählte Route, mitten auf der Runde eingestiegen: Liegt der Start nah voraus
            // (höchstens 2 km bzw. ein Viertel der Runde), ist das Stück bis dorthin die Anfahrt und
            // Runde 1 beginnt am Start. Weiter weg zählt das angefangene Stück schon als Runde 1.
            const rest = L - (this.u - L0);
            if (firstLock && this.joined && this.route.loop && this.u >= L0 && this.u < L0 + L && rest <= Math.max(200000, L / 4)) {
                this.preLap = true;
            }
            const near = Math.max(200000, L / 4);
            if (this.preLap && this.u < L0) {
                this.preLap = false; // auf der gespeicherten Anfahrt angekommen
            } else if (this.preLap && this.u >= L0 + L) {
                this.u -= L; // Rundenstart überfahren: jetzt beginnt Runde 1
                this.preLap = false;
            } else if (this.preLap && !firstLock && this.route.loop && prevU >= L0 && L - (prevU - L0) < near
                && this.u >= L0 && this.u - L0 < near && this.u < prevU) {
                // Vom Rundenende über das (in den Daten fehlende) Verbindungsstück zum Rundenstart: Runde 1 beginnt
                this.preLap = false;
            }
        } else if (this.u != null && this.route.loop && this.route.gap > 2000 && this.u >= L0 && L - (this.u - L0) % L < 10000) {
            // Rundenende erreicht, Verbindungsstück zum Rundenstart ist nicht in den Daten: kein Fehler.
            // Was man darauf schon gefahren ist, zählt Zwifts Distanz (für die Restanzeige).
            if (!this.transfer) this.transferFrom = state.distance;
            this.transfer = true;
            this.transferDone = state.distance != null && this.transferFrom != null ? Math.max(0, state.distance - this.transferFrom) * 100 : 0;
        } else if (this.u == null || this.misses >= 3) {
            this.offRoute = true;
        }
        // Auf einer Straße der Route, aber in Gegenrichtung unterwegs? (Dann hilft Wenden.)
        this.wrongWay = false;
        if (chosen) { this.transfer = false; this.transferDone = 0; }
        // Abseits der eigenen Route: so weit vor oder hinter der verlassenen Stelle gilt die Route wieder (siehe _ownRelock)
        this.resumeRange = this.offRoute && this.leftRoute && this.route.own && this.u != null && this.goodDist != null && state.distance != null
            ? Math.max(0, state.distance - this.goodDist) * 100 + RESUME_SLACK : null;
        if (this.offRoute && state.roadId != null && state.roadTime != null && state.forward != null) {
            const back = !state.forward;
            // Eigene Route schon unterwegs verlassen: nur Stücke nahe der verlassenen Stelle zählen
            // Eigene Route, noch nicht eingestiegen: nur das Stück am Start zählt. Sonst hieß es am
            // 25.11.2026 beim Losfahren „wenden“, weil man gegen ein Stück bei km 30 von „France one“
            // stand, obwohl der Weg zum Start geradeaus weiterging.
            const ok = d => this.route.own && this.u == null ? d <= L0 + OWN_START_ZONE
                : this.resumeRange == null || Math.abs(d - this.u) <= this.resumeRange;
            this.wrongWay = roadMatches(this.route.lap, state.roadId, state.roadTime, back).some(d => ok(L0 + d))
                || (!!this.route.leadin && roadMatches(this.route.leadin, state.roadId, state.roadTime, back).some(ok));
        }
        return this.snapshot();
    }

    // Eigene Route verlassen und wieder auf einer Straße der Route: Weiter geht es nahe der Stelle, wo
    // man sie verlassen hat, höchstens so weit davor oder dahinter, wie man inzwischen gefahren ist
    // (plus 500 m; z. B. nach dem Wenden ein Stück zurück, Kreisel-Fahrt vom 20.11.2026). Eine Stelle weit
    // dahinter oder weit voraus gilt erst nach einer Minute (wie der Einstieg mitten in der Route).
    // Fahrt vom 25.11.2026, „France one“ (kein Rundkurs, Start und Ziel nebeneinander): Nach einer
    // falschen Abzweigung bei km 33 landete man auf dem Startstück, das Navi sprang sofort auf km 0
    // und führte die Route von vorn.
    _ownRelock(state, now) {
        const prevU = this.u;
        // Rundkurs: Stellen in der Runde um die verlassene Stelle herum, nicht in Runde 1
        const cands = this._candidates(state, this.route.loop ? Math.max(0, prevU - this.L / 2) : 0);
        if (!cands.length) { this.relock = null; return null; }
        const ridden = state.distance != null && this.goodDist != null ? Math.max(0, state.distance - this.goodDist) * 100 : 0;
        const nearest = list => list.reduce((a, b) => Math.abs(b.u - prevU) < Math.abs(a.u - prevU) ? b : a);
        const plausible = cands.filter(c => Math.abs(c.u - prevU) <= ridden + RESUME_SLACK);
        if (plausible.length) return nearest(plausible);
        // Eine Minute auf demselben Stück der Route (folgt man ihr, wandert die Stelle mit)
        const best = nearest(cands);
        const r = this.relock, dist = state.distance ?? 0;
        if (!r || Math.abs(best.u - (r.u + (dist - r.dist) * 100)) > 30000) {
            this.relock = {u: best.u, dist, since: now};
            return null;
        }
        return now - r.since >= OWN_JOIN_MS ? best : null;
    }

    snapshot() {
        const {L0, L, u, route} = this;
        if (u == null) return {onRoute: false, offRoute: true, wrongWay: !!this.wrongWay, L0, L};
        // Auch während der Anfahrt gilt: abseits ist abseits (sonst bliebe die Anzeige einfach stehen).
        if (this.preLap && !this.offRoute) {
            // Fehlendes Verbindungsstück bis zum Rundenstart aus Zwifts Längenangabe schätzen;
            // was davon schon gefahren ist, abziehen.
            const missing = Math.max(route.gap || 0, route.distance * 100 - L, 0);
            return {onRoute: true, offRoute: false, wrongWay: false, u, L0, L, phase: 'approach', lap: 1, lapPos: (u - L0) % L,
                approachLeft: Math.max(0, Math.max(0, L0 + L - u) + missing - (this.transfer ? this.transferDone || 0 : 0)),
                finished: false, transfer: !!this.transfer, method: this.method};
        }
        const inLeadin = u < L0;
        const lapIndex = inLeadin ? 0 : Math.floor((u - L0) / L);
        const finished = !route.loop && u >= L0 + L;
        return {
            onRoute: !this.offRoute,
            offRoute: !!this.offRoute,
            wrongWay: !!this.wrongWay,
            u, L0, L,
            phase: inLeadin ? 'leadin' : 'lap',
            lap: Math.min(lapIndex, route.loop ? Infinity : 0) + 1,
            lapPos: inLeadin ? 0 : (finished ? L : (u - L0) % L),
            finished,
            transfer: !!this.transfer,
            method: this.method,
            resumeRange: this.resumeRange ?? null,
        };
    }
}
