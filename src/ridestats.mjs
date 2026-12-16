// Kennzahlen einer Fahrt aus Sekundenwerten: NP, Bestleistungen, Zeit in Zonen, Anstieg.
// Reine Rechnung ohne Ein-/Ausgabe.

// Obergrenzen der Zonen 1–5 in % FTP (wie ZONES in public/index.html); darüber Zone 6
export const ZONE_LIMITS = [60, 76, 90, 105, 119];

// Zone 0..5 zu einer Leistung; ohne FTP gibt es keine Zone (0)
export function zoneOf(watts, ftp) {
    if (!(ftp > 0)) return 0;
    const pct = watts / ftp * 100;
    let z = 0;
    while (z < ZONE_LIMITS.length && pct >= ZONE_LIMITS[z]) z++;
    return z;
}

// Messpunkte [tMs, Wert] auf ein 1-s-Raster ab dem ersten Zeitpunkt bringen.
// Ein Wert gilt bis zum nächsten Messpunkt; bei einer Lücke über 5 s zählt er nur für seine
// eigene Sekunde, danach 0.
export function toSeconds(samples) {
    if (!samples || !samples.length) return [];
    const t0 = samples[0][0];
    const len = Math.floor((samples[samples.length - 1][0] - t0) / 1000) + 1;
    const out = new Array(len).fill(0);
    for (let i = 0; i < samples.length; i++) {
        const from = Math.floor((samples[i][0] - t0) / 1000);
        let to = from + 1;
        if (i + 1 < samples.length) {
            const gap = samples[i + 1][0] - samples[i][0];
            to = gap > 5000 ? from + 1 : Math.floor((samples[i + 1][0] - t0) / 1000);
        }
        for (let s = from; s < to && s < len; s++) out[s] = samples[i][1];
    }
    return out;
}

// Normalized Power: 30-s-gleitendes Mittel, 4. Potenz, Mittel, 4. Wurzel; unter 30 s null
export function normalizedPower(sec) {
    if (!sec || sec.length < 30) return null;
    let win = 0, sum4 = 0, n = 0;
    for (let i = 0; i < sec.length; i++) {
        win += sec[i];
        if (i >= 30) win -= sec[i - 30];
        if (i >= 29) { sum4 += (win / 30) ** 4; n++; }
    }
    return (sum4 / n) ** 0.25;
}

// Höchster Mittelwert über windowS Sekunden; bei kürzerer Fahrt null
export function bestAvg(sec, windowS) {
    if (!sec || sec.length < windowS || windowS < 1) return null;
    let win = 0, best = -Infinity;
    for (let i = 0; i < sec.length; i++) {
        win += sec[i];
        if (i >= windowS) win -= sec[i - windowS];
        if (i >= windowS - 1 && win > best) best = win;
    }
    return best / windowS;
}

// Sekunden je Zone 0..5
export function zoneSeconds(sec, ftp) {
    const z = [0, 0, 0, 0, 0, 0];
    for (const w of sec || []) z[zoneOf(w, ftp)]++;
    return z;
}

// Summe aller Anstiege einer Höhenreihe (m)
export function ascent(alts) {
    let up = 0;
    for (let i = 1; i < (alts || []).length; i++) if (alts[i] > alts[i - 1]) up += alts[i] - alts[i - 1];
    return up;
}

const maxOrNull = arr => {
    let m = 0;
    for (const v of arr || []) if (v > m) m = v;
    return m > 0 ? m : null;
};

// Kennzahlen aus den Sekundenreihen (speed in km/h). kg wird hier nicht gebraucht,
// W/kg rechnen die Verbraucher selbst.
export function stats(sec, ftp, kg) {
    const power = sec.power || [];
    const np = normalizedPower(power);
    return {
        np,
        if: np != null && ftp > 0 ? np / ftp : null,
        maxW: maxOrNull(power),
        maxH: maxOrNull(sec.hr),
        maxV: maxOrNull(sec.speed),
        best: {
            '5s': bestAvg(power, 5),
            '1min': bestAvg(power, 60),
            '5min': bestAvg(power, 300),
            '20min': bestAvg(power, 1200),
        },
        zones: zoneSeconds(power, ftp),
    };
}
