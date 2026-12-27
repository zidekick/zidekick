// Einheiten der Anzeige: metrisch (km, m, km/h, min/km) oder imperial (mi, ft, mph, min/mi).
// Eingestellt in der Steuerung neben der Sprache; der Server schreibt sie als data-units in <html>.
// Gespeichert, gerechnet und exportiert wird immer metrisch, umgerechnet wird nur beim Anzeigen.
// Watt, W/kg und FTP bleiben gleich. Eingaben (z. B. Gewicht) bleiben in kg.
(() => {
    const html = document.documentElement;
    const imp = html.dataset.units === 'imperial';
    const LOC = {de: 'de-DE', en: 'en-GB', fr: 'fr-FR', es: 'es-ES', it: 'it-IT'}[html.lang] || 'de-DE';
    const MI = 1.609344, FT = 0.3048;
    const fmt = (v, d) => v.toLocaleString(LOC, {minimumFractionDigits: d, maximumFractionDigits: d});
    const fmtMax = (v, d) => v.toLocaleString(LOC, {maximumFractionDigits: d});
    window.zkUnits = {
        imperial: imp,
        DIST: imp ? 'mi' : 'km', ELEV: imp ? 'ft' : 'm', SPEED: imp ? 'mph' : 'km/h', PACE: imp ? '/mi' : '/km',
        // Zahlen in der eingestellten Einheit (für Rechnungen, Achsen und Diagramme)
        dist: km => imp ? km / MI : km,         // km → km oder mi
        elev: m => imp ? m / FT : m,            // m → m oder ft
        speed: kmh => imp ? kmh / MI : kmh,     // km/h → km/h oder mph
        // Umkehrung: Zahl in der Anzeige-Einheit zurück in km (z. B. Achsenschritte)
        toKm: v => imp ? v * MI : v,
        // Fertige Texte mit Einheit
        km: (km, d = 1) => fmt(imp ? km / MI : km, d) + (imp ? ' mi' : ' km'),
        kmMax: (km, d = 1) => fmtMax(imp ? km / MI : km, d) + (imp ? ' mi' : ' km'),
        m: m => Math.round(imp ? m / FT : m).toLocaleString(LOC) + (imp ? ' ft' : ' m'),
        kmh: (kmh, d = 0) => fmt(imp ? kmh / MI : kmh, d) + (imp ? ' mph' : ' km/h'),
        // Kurze Wege: unter 1 km bzw. 0,1 mi in m bzw. ft (auf 10 gerundet), sonst km bzw. mi
        short: m => imp
            ? (m >= 160.9344 ? fmtMax(m / 1000 / MI, 1) + ' mi' : Math.round(m / FT / 10) * 10 + ' ft')
            : (m >= 1000 ? fmtMax(m / 1000, 1) + ' km' : Math.round(m / 10) * 10 + ' m'),
        // Pace aus km/h: Sekunden je km bzw. mi
        paceSec: kmh => Math.round(3600 / (imp ? kmh / MI : kmh)),
    };
})();
