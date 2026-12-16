// Rechnungen der Übersicht auf der Datenseite (daten.html): Summen, Wochen, Bestwerte, Zonen, Listen.
// Ohne Texte und ohne Seite, damit test/datenseite-api.mjs sie direkt prüfen kann. Eingabe: Fahrten aus
// /api/daten/uebersicht (nach Start geordnet), schon nach Welt gefiltert.
'use strict';
(function (g) {
    const GROUPS = ['own', 'zwift', 'portal'];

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

    // Summen über alle Fahrten (Teilrunden zählen mit): Zeit (s), Strecke (m), Höhenmeter, Zahl der Fahrten und Routen
    function totals(rides) {
        const t = {time: 0, dist: 0, ascent: 0, rides: rides.length, routes: new Set(rides.map(r => r.routeKey)).size, first: null};
        for (const r of rides) {
            t.time += r.time || 0; t.dist += r.dist || 0; t.ascent += r.ascent || 0;
            if (t.first == null || r.start < t.first) t.first = r.start;
        }
        return t;
    }

    // Wochen vom Montag der ersten Fahrt bis zur Woche von now, leere Wochen dazwischen eingeschlossen;
    // je Woche und Gruppe Strecke d (m), Zeit t (s), Höhenmeter a
    function weeks(rides, now) {
        if (!rides.length) return [];
        const first = weekStart(Math.min(...rides.map(r => r.start)));
        const last = weekStart(Math.max(now, ...rides.map(r => r.start)));
        const out = [], at = new Map();
        for (let w = first; w <= last; w = nextWeek(w)) {
            const e = {start: w};
            for (const k of GROUPS) e[k] = {d: 0, t: 0, a: 0};
            at.set(w, e);
            out.push(e);
        }
        for (const r of rides) {
            const e = at.get(weekStart(r.start)), o = e?.[GROUPS.includes(r.group) ? r.group : 'own'];
            if (!o) continue;
            o.d += r.dist || 0; o.t += r.time || 0; o.a += r.ascent || 0;
        }
        return out;
    }
    // Summe einer Woche über alle Gruppen; m: 'd', 't' oder 'a'
    const weekSum = (w, m) => GROUPS.reduce((s, k) => s + w[k][m], 0);
    // Diese Woche (letzte der Liste) und Schnitt der Strecke der Wochen davor; ohne Vorwoche avg = null
    function thisWeek(list) {
        const cur = list.at(-1);
        if (!cur) return null;
        const prev = list.slice(0, -1);
        return {start: cur.start, d: weekSum(cur, 'd'), t: weekSum(cur, 't'), a: weekSum(cur, 'a'),
            avg: prev.length ? prev.reduce((s, w) => s + weekSum(w, 'd'), 0) / prev.length : null};
    }

    // Bestwerte: je Wert die Fahrt mit dem höchsten; Teilrunden zählen nicht (Start fehlt). Fehlt der Wert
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
                if (r.partial) continue;
                const v = get(r);
                if (!Number.isFinite(v) || v <= 0) continue;
                if (!out[k] || v > out[k].value) out[k] = {ride: r, value: v};
            }
        }
        return out;
    }

    // Zeit in Zonen (s) über alle Fahrten mit Zonen; ftp: FTP der neuesten Fahrt, die eine hat
    function zones(rides) {
        const z = [0, 0, 0, 0, 0, 0];
        for (const r of rides) if (Array.isArray(r.zones)) r.zones.forEach((s, i) => { if (i < 6) z[i] += s || 0; });
        let ftp = null;
        for (const r of rides) if (r.ftp > 0 && (ftp == null || r.start >= ftp.start)) ftp = r;
        return {secs: z, total: z.reduce((a, b) => a + b, 0), ftp: ftp?.ftp ?? null};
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

    g.zkUebersicht = {GROUPS, weekStart, nextWeek, totals, weeks, weekSum, thisWeek, bests, zones, recent, top};
})(typeof window !== 'undefined' ? window : globalThis);
