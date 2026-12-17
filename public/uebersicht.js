// Rechnungen der Übersicht auf der Datenseite (daten.html): Summen, Wochen, Bestwerte, Zonen, Listen.
// Ohne Texte und ohne Seite, damit test/datenseite-api.mjs sie direkt prüfen kann. Eingabe aus
// /api/daten/uebersicht, schon nach Welt gefiltert: rides = Runden auf Routen (nach Start geordnet),
// acts = ganze Zwift-Aktivitäten (FIT-Dateien und Mitschrift). Gesamtzahlen, Wochen und Zonen kommen aus
// den Aktivitäten; was darin nicht auf einer Route gefahren ist (Anfahrt, Zwischenstrecken, Freeride,
// alte Fahrten), ist die Gruppe „none“. Ohne acts (oder leer) zählen nur die Runden, wie früher.
// Aktivitäten mit Mitschrift tragen on = {Gruppe: {d, t, a}}: Strecke, Zeit, Höhenmeter auf zählbaren Routen.
// Was davon nicht in vollen Runden liegt, sind abgebrochene Runden (ab je Gruppe).
'use strict';
(function (g) {
    const GROUPS = ['own', 'zwift', 'portal'];
    const WGROUPS = [...GROUPS, 'none'];   // Gruppen der Wochenbalken
    const TOL = 60 * 1000;                 // Spielraum, wenn eine Runde keine Aktivität zeitlich überdeckt

    // Beginn der Woche (Montag 0:00 Ortszeit) zu einem Zeitpunkt in ms
    function weekStart(ms) {
        const d = new Date(ms);
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() - (d.getDay() + 6) % 7);
        return d.getTime();
    }
    // Montag der Folgewoche; über den Kalender, damit die Umstellung auf Sommer- oder Winterzeit nicht verrutscht
    function nextWeek(ms) {
        const d = new Date(ms);
        d.setDate(d.getDate() + 7);
        return d.getTime();
    }

    // Runden den Aktivitäten zuordnen: inside = Map(Aktivität -> Runden), orphans = Runden ohne Aktivität
    // (zählen zusätzlich, z. B. eine eben beendete Fahrt, deren Aktivität noch fehlt)
    // Zur Aktivität mit der größten zeitlichen Überdeckung der Runde [start, start + time]; ohne Überdeckung
    // zu einer, in der sie beginnt (1 min Spielraum). Gleiche Regel wie assignLaps() in src/activities.mjs.
    function actOf(acts, r) {
        const end = r.start + (r.time || 0) * 1000;
        let best = null, bo = 0;
        for (const x of acts) {
            const o = Math.min(end, x.end) - Math.max(r.start, x.start);
            if (o > bo) { bo = o; best = x; }
        }
        return best || acts.find(x => r.start >= x.start - TOL && r.start <= x.end + TOL) || null;
    }
    function assign(rides, acts) {
        const inside = new Map((acts || []).map(a => [a, []])), orphans = [];
        for (const r of rides) {
            const a = actOf(acts || [], r);
            if (a) inside.get(a).push(r); else orphans.push(r);
        }
        return {inside, orphans};
    }
    // Aktivitäten ohne die Gruppe der Runden laps (Kopien): für den Weltfilter, bei dem Climb Portal ganz
    // herausfällt. Abgezogen wird je Gruppe der Runden das Größere aus vollen Runden und Anteil auf der Route
    // (on, schließt abgebrochene Runden ein); Zonen nur die der Runden. Nie negativ; on verliert die Gruppe.
    // Bleibt keine Strecke, fällt die Aktivität weg.
    const KEY = {dist: 'd', time: 't', ascent: 'a'};
    function without(acts, laps) {
        const {inside} = assign(laps, acts);
        const gs = new Set(laps.map(r => r.group));
        const out = [];
        for (const [a, ls] of inside) {
            const hit = [...gs].filter(g => ls.some(r => r.group === g) || a.on?.[g]);
            if (!hit.length) { out.push(a); continue; }
            const part = k => hit.reduce((s, g) => s + Math.max(ls.filter(r => r.group === g).reduce((x, r) => x + (r[k] || 0), 0), a.on?.[g]?.[KEY[k]] || 0), 0);
            const sub = k => Math.max(0, (a[k] || 0) - part(k));
            const zones = Array.isArray(a.zones) ? a.zones.map((z, i) => Math.max(0, z - ls.reduce((s, r) => s + (r.zones?.[i] || 0), 0))) : a.zones;
            const b = {...a, dist: sub('dist'), time: sub('time'), ascent: sub('ascent'), zones};
            if (a.on) { b.on = {...a.on}; for (const g of hit) delete b.on[g]; }
            if (b.dist > 0) out.push(b);
        }
        return out;
    }

    // Summen: Zeit (s), Strecke (m), Höhenmeter, Zahl der Fahrten (Aktivitäten plus Runden ohne Aktivität),
    // davon auf erkannten Routen (onRoutes), Zahl der Routen, Beginn der ersten. Teilrunden zählen mit.
    function totals(rides, acts) {
        const {inside, orphans} = assign(rides, acts);
        const all = [...inside.keys(), ...orphans];
        const t = {time: 0, dist: 0, ascent: 0, rides: all.length, onRoutes: [...inside.values()].filter(l => l.length).length + orphans.length,
            routes: new Set(rides.map(r => r.routeKey)).size, first: null};
        for (const r of all) {
            t.time += r.time || 0; t.dist += r.dist || 0; t.ascent += r.ascent || 0;
            if (t.first == null || r.start < t.first) t.first = r.start;
        }
        return t;
    }

    // Wochen vom Montag der ersten Fahrt bis zur Woche von now, leere Wochen dazwischen eingeschlossen;
    // je Woche und Gruppe Strecke d (m), Zeit t (s), Höhenmeter a. Volle Runden zählen in ihrer Gruppe (in der Woche
    // ihrer Aktivität), abgebrochene Runden in ab[Gruppe]: Anteil der Aktivität auf Routen dieser Gruppe (on) minus
    // ihre vollen Runden, nie unter 0 und höchstens bis zur Aktivität. Der Rest jeder Aktivität ist „none“.
    // Summe je Woche (weekSum) = Aktivitäten plus Runden ohne Aktivität.
    function weeks(rides, now, acts) {
        const {inside, orphans} = assign(rides, acts);
        const starts = [...inside.keys(), ...orphans].map(r => r.start);
        if (!starts.length) return [];
        const first = weekStart(Math.min(...starts));
        const last = weekStart(Math.max(now, ...starts));
        const out = [], at = new Map();
        for (let w = first; w <= last; w = nextWeek(w)) {
            const e = {start: w, ab: {}};
            for (const k of WGROUPS) e[k] = {d: 0, t: 0, a: 0};
            for (const k of GROUPS) e.ab[k] = {d: 0, t: 0, a: 0};
            at.set(w, e);
            out.push(e);
        }
        const add = (e, k, d, t, a) => { const o = e?.[k]; if (o) { o.d += d; o.t += t; o.a += a; } };
        const grp = r => (GROUPS.includes(r.group) ? r.group : 'own');
        // Runden zusammen länger als ihre Aktivität (Runde zählt die volle Rundenlänge, die Zeit mit Stillstand):
        // je Wert anteilig auf die Aktivität gekürzt, damit die Woche genau die Aktivitäten summiert
        const fit = (total, parts) => { const sum = parts.reduce((x, v) => x + v, 0); return sum > total ? (sum ? total / sum : 0) : 1; };
        for (const [a, laps] of inside) {
            const e = at.get(weekStart(a.start));
            const D = a.dist || 0, T = a.time || 0, A = a.ascent || 0;
            const fd = fit(D, laps.map(r => r.dist || 0)), ft = fit(T, laps.map(r => r.time || 0)), fa = fit(A, laps.map(r => r.ascent || 0));
            let d = D, t = T, up = A;
            const full = {};
            for (const g of GROUPS) full[g] = {d: 0, t: 0, a: 0};
            for (const r of laps) {
                const rd = (r.dist || 0) * fd, rt = (r.time || 0) * ft, ra = (r.ascent || 0) * fa, f = full[grp(r)];
                add(e, grp(r), rd, rt, ra); d -= rd; t -= rt; up -= ra;
                f.d += rd; f.t += rt; f.a += ra;
            }
            d = Math.max(0, d); t = Math.max(0, t); up = Math.max(0, up);
            for (const g of GROUPS) {
                const on = a.on?.[g];
                if (!on) continue;
                const bd = Math.min(d, Math.max(0, (on.d || 0) - full[g].d)), bt = Math.min(t, Math.max(0, (on.t || 0) - full[g].t)), ba = Math.min(up, Math.max(0, (on.a || 0) - full[g].a));
                if (e) { e.ab[g].d += bd; e.ab[g].t += bt; e.ab[g].a += ba; }
                d -= bd; t -= bt; up -= ba;
            }
            add(e, 'none', d, t, up);
        }
        for (const r of orphans) add(at.get(weekStart(r.start)), grp(r), r.dist || 0, r.time || 0, r.ascent || 0);
        return out;
    }
    // Summe einer Woche über alle Gruppen, abgebrochene Runden eingeschlossen; m: 'd', 't' oder 'a'
    const weekSum = (w, m) => WGROUPS.reduce((s, k) => s + (w[k]?.[m] || 0), 0) + GROUPS.reduce((s, k) => s + (w.ab?.[k]?.[m] || 0), 0);
    // Diese Woche (letzte der Liste) und Schnitt der Strecke der Wochen davor; ohne Vorwoche avg = null
    function thisWeek(list) {
        const cur = list.at(-1);
        if (!cur) return null;
        const prev = list.slice(0, -1);
        return {start: cur.start, d: weekSum(cur, 'd'), t: weekSum(cur, 't'), a: weekSum(cur, 'a'),
            avg: prev.length ? prev.reduce((s, w) => s + weekSum(w, 'd'), 0) / prev.length : null};
    }

    // Bestwerte: je Wert die Fahrt mit dem höchsten, Teilrunden eingeschlossen (gefahren ist gefahren). Fehlt der Wert
    // in allen Fahrten, fehlt der Eintrag. Ergebnis: {key: {ride, value}}
    const BESTS = {
        maxW: r => r.stats?.maxW, maxV: r => r.stats?.maxV,
        b5s: r => r.stats?.best?.['5s'], b1min: r => r.stats?.best?.['1min'], b5min: r => r.stats?.best?.['5min'], b20min: r => r.stats?.best?.['20min'],
        longest: r => r.dist, maxH: r => r.stats?.maxH,
    };
    function bests(rides) {
        const out = {};
        for (const [k, get] of Object.entries(BESTS)) {
            for (const r of rides) {
                const v = get(r);
                if (!Number.isFinite(v) || v <= 0) continue;
                if (!out[k] || v > out[k].value) out[k] = {ride: r, value: v};
            }
        }
        return out;
    }

    // Zeit in Zonen (s) über alle Aktivitäten (plus Runden ohne Aktivität) mit Zonen; missing: Zahl ohne Zonen
    // (kein Leistungsmesser oder keine FTP), nicht mitgezählt; ftp: FTP der neuesten Fahrt, die eine hat
    function zones(rides, acts) {
        const {inside, orphans} = assign(rides, acts);
        const all = [...inside.keys(), ...orphans];
        const z = [0, 0, 0, 0, 0, 0];
        let missing = 0;
        for (const r of all) {
            if (Array.isArray(r.zones)) r.zones.forEach((s, i) => { if (i < 6) z[i] += s || 0; });
            else missing++;
        }
        let ftp = null;
        for (const r of [...rides, ...(acts || [])]) if (r.ftp > 0 && (ftp == null || r.start >= ftp.start)) ftp = r;
        return {secs: z, total: z.reduce((a, b) => a + b, 0), ftp: ftp?.ftp ?? null, missing};
    }

    // Die letzten n Fahrten, neueste zuerst
    const recent = (rides, n) => rides.slice().sort((a, b) => b.start - a.start).slice(0, n);
    // Die n Routen mit der meisten Zeit: {routeKey, group, name, count, dist, time}; Name der neuesten Fahrt
    function top(rides, n) {
        const by = new Map();
        for (const r of rides.slice().sort((a, b) => a.start - b.start)) {
            let o = by.get(r.routeKey);
            if (!o) by.set(r.routeKey, o = {routeKey: r.routeKey, group: r.group, name: r.name, count: 0, dist: 0, time: 0});
            o.name = r.name; o.count++; o.dist += r.dist || 0; o.time += r.time || 0;
        }
        return [...by.values()].sort((a, b) => b.time - a.time || b.count - a.count).slice(0, n);
    }

    // Routenansicht: wie viele Werte (Tempo, Watt, Puls, Kadenz, Gang) gleichzeitig in Tabelle und Auswahl.
    // Regel: 1 Fahrt alle 5, 2 Fahrten 2, ab 3 Fahrten 1; passen mehr Spalten in die Tabelle
    // (fit = Zahl der Datenspalten, die nebeneinander Platz haben), dann so viele, wie für alle Fahrten passen.
    // Immer mindestens 1, höchstens 5.
    function maxMetrics(rides, fit) {
        const n = Math.max(1, rides | 0);
        const rule = n === 1 ? 5 : n === 2 ? 2 : 1;
        const room = fit > 0 ? Math.floor(fit / n) : 0;
        return Math.max(1, Math.min(5, Math.max(rule, room)));
    }

    g.zkUebersicht = {GROUPS, WGROUPS, weekStart, nextWeek, assign, without, totals, weeks, weekSum, thisWeek, bests, zones, recent, top, maxMetrics};
})(typeof window !== 'undefined' ? window : globalThis);
