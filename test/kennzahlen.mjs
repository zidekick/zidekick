// Prüft die Kennzahlen einer Fahrt (NP, Bestleistungen, Zonen, Anstieg). Aufruf: node test/kennzahlen.mjs
import {checker} from './replay.mjs';
import {ZONE_LIMITS, zoneOf, toSeconds, normalizedPower, bestAvg, zoneSeconds, ascent, stats} from '../src/ridestats.mjs';

const {check, abort, report} = checker('Kennzahlen');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
try {
    check(same(ZONE_LIMITS, [60, 76, 90, 105, 119]), 'Zonengrenzen', String(ZONE_LIMITS));

    const flat = Array(120).fill(200);
    check(normalizedPower(flat) === 200, 'NP konstant 200 W', String(normalizedPower(flat)));
    check(bestAvg(flat, 5) === 200, 'Bestwert 5 s konstant', String(bestAvg(flat, 5)));
    check(bestAvg(flat, 60) === 200, 'Bestwert 1 min konstant', String(bestAvg(flat, 60)));
    check(bestAvg(flat, 300) === null, 'Bestwert 5 min bei 120 s Fahrt: null', String(bestAvg(flat, 300)));
    check(normalizedPower(Array(29).fill(200)) === null, 'NP unter 30 s: null');

    const mix = [...Array(60).fill(100), ...Array(60).fill(300)];
    check(bestAvg(mix, 60) === 300, 'Bestwert 1 min gemischt', String(bestAvg(mix, 60)));
    // unabhängige Rechnung: 30-s-Mittel, 4. Potenz, Mittel, 4. Wurzel
    let sum4 = 0, n = 0;
    for (let i = 29; i < mix.length; i++) {
        let s = 0;
        for (let j = i - 29; j <= i; j++) s += mix[j];
        sum4 += (s / 30) ** 4; n++;
    }
    const want = (sum4 / n) ** 0.25;
    const np = normalizedPower(mix);
    check(np > 200 && np < 300, 'NP gemischt zwischen 200 und 300', String(np));
    check(Math.abs(np - want) < 1e-9, 'NP gemischt = unabhängige Rechnung', `${np} / ${want}`);

    check(zoneOf(179, 300) === 0, 'Zone 179/300', String(zoneOf(179, 300)));
    check(zoneOf(180, 300) === 1, 'Zone 180/300', String(zoneOf(180, 300)));
    check(zoneOf(357, 300) === 5, 'Zone 357/300', String(zoneOf(357, 300)));
    const zs = zoneSeconds([...Array(10).fill(180), ...Array(5).fill(400)], 300);
    check(same(zs, [0, 10, 0, 0, 0, 5]), 'Zonensekunden', JSON.stringify(zs));

    const ts = toSeconds([[0, 100], [2000, 200], [10000, 300]]);
    check(same(ts, [100, 100, 200, 0, 0, 0, 0, 0, 0, 0, 300]), 'toSeconds mit Lücke', JSON.stringify(ts));

    check(ascent([100, 105, 103, 110]) === 12, 'Anstieg', String(ascent([100, 105, 103, 110])));

    const st = stats({power: flat, hr: Array(120).fill(0), cad: Array(120).fill(80), speed: Array(120).fill(30)}, 250, 70);
    check(st.maxH === null, 'maxH null bei Puls nur 0', String(st.maxH));
    check(st.maxW === 200 && st.maxV === 30, 'maxW/maxV', `${st.maxW} ${st.maxV}`);
    check(st.np === 200 && Math.abs(st.if - 0.8) < 1e-9, 'NP und IF', `${st.np} ${st.if}`);
    check(st.best['1min'] === 200 && st.best['5min'] === null && st.best['5s'] === 200, 'Bestwerte in stats', JSON.stringify(st.best));
    check(st.zones.length === 6 && st.zones.reduce((a, b) => a + b, 0) === 120, 'Zonen in stats', JSON.stringify(st.zones));
    check(stats({power: flat, hr: [], cad: [], speed: []}, null, null).if === null, 'IF ohne FTP: null');
} catch (e) { abort(e); }
report();
