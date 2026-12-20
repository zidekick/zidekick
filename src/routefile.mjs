// Eigene Routen als Datei austauschen. Die Datei enthält nur, was die Route festlegt (Name, Welt,
// Sportart, Rundkurs, Wegpunkte); Länge und Höhenmeter stehen zur Ansicht drin, beim Import rechnet
// ZIDEKICK sie aus den Wegpunkten neu. parseRouteFile prüft eine fremde Datei streng: Alles außer
// diesen Feldern wird verworfen, jeder Wert muss im erlaubten Bereich liegen, sonst gilt die ganze
// Datei als fehlerhaft (mit Grund). Der Name bleibt reiner Text (die Seiten zeigen ihn nie als HTML).

import {tx} from './i18n.mjs';

export const ROUTE_FORMAT = 'zidekick-route';
export const ROUTE_FILE_VERSION = 1;
export const MAX_FILE_BYTES = 100 * 1024;
export const MAX_WAYPOINTS = 200;
export const MAX_NAME = 80;
const MAX_COORD = 1e8; // cm, weit jenseits jeder Zwift-Welt

// Gespeicherte Route -> Inhalt der Exportdatei
export function exportRoute(entry) {
    return {
        format: ROUTE_FORMAT, version: ROUTE_FILE_VERSION,
        name: entry.name, world: entry.world, sport: entry.sport === 'run' ? 'run' : 'ride', loop: !!entry.loop,
        distance: entry.distance, ascent: entry.ascent,
        waypoints: entry.waypoints.map(w => ({road: w.road, rt: w.rt, x: w.x, z: w.z})),
    };
}

// Dateiname: Routenname ohne Zeichen, die in Dateinamen stören
export function exportFileName(name) {
    const base = String(name || '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/^[\s.]+/, '').replace(/\s+/g, ' ').trim().slice(0, 60);
    return (base || 'Route') + '.zidekick.json';
}

// Name säubern: Steuerzeichen und Zeilenumbrüche raus, Leerraum zusammenfassen, auf MAX_NAME kürzen
export const cleanName = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();

// Freier Name: bei Gleichheit (ohne Groß/klein) „Name (2)“, „Name (3)“ …
export function uniqueName(name, taken) {
    const have = new Set(taken.map(n => String(n).toLowerCase()));
    if (!have.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) {
        const suffix = ` (${i})`, cand = name.slice(0, MAX_NAME - suffix.length).trim() + suffix;
        if (!have.has(cand.toLowerCase())) return cand;
    }
}

const isInt = v => Number.isInteger(v);
const isNum = v => typeof v === 'number' && Number.isFinite(v);

// Fremde Datei (schon als JSON gelesen) prüfen. worlds: bekannte Welten {id: Name}; hasRoad(world, road):
// gibt es die Straße in der Welt. Ergebnis {route: {name, world, sport, loop, waypoints}} oder {error: Text}.
export function parseRouteFile(data, {worlds, hasRoad}) {
    const err = error => ({error});
    if (!data || typeof data !== 'object' || Array.isArray(data))
        return err(tx('Keine ZIDEKICK-Route: Die Datei enthält kein Routenobjekt.', 'Not a ZIDEKICK route: the file contains no route object.'));
    if (data.format !== ROUTE_FORMAT)
        return err(tx('Keine ZIDEKICK-Route: Kennung „format“ fehlt oder stimmt nicht.', 'Not a ZIDEKICK route: the “format” marker is missing or wrong.'));
    if (!isInt(data.version) || data.version < 1)
        return err(tx('Unbekannte Dateiversion.', 'Unknown file version.'));
    if (data.version > ROUTE_FILE_VERSION)
        return err(tx('Die Datei stammt aus einer neueren ZIDEKICK-Version. Bitte ZIDEKICK aktualisieren.', 'The file comes from a newer ZIDEKICK version. Please update ZIDEKICK.'));
    if (typeof data.name !== 'string') return err(tx('Der Routenname fehlt.', 'The route name is missing.'));
    const name = cleanName(data.name);
    if (!name) return err(tx('Der Routenname ist leer.', 'The route name is empty.'));
    if (!isInt(data.world) || !Object.hasOwn(worlds, data.world))
        return err(tx('Unbekannte Welt ({w}).', 'Unknown world ({w}).', {w: String(data.world).slice(0, 20)}));
    if (data.sport != null && data.sport !== 'ride' && data.sport !== 'run')
        return err(tx('Unbekannte Sportart.', 'Unknown sport.'));
    if (data.loop != null && typeof data.loop !== 'boolean')
        return err(tx('Angabe „Rundkurs“ ist ungültig.', 'The “loop” value is invalid.'));
    const wps = data.waypoints;
    if (!Array.isArray(wps) || wps.length < 2)
        return err(tx('Mindestens zwei Wegpunkte nötig.', 'At least two waypoints needed.'));
    if (wps.length > MAX_WAYPOINTS)
        return err(tx('Zu viele Wegpunkte ({n}, höchstens {max}).', 'Too many waypoints ({n}, at most {max}).', {n: wps.length, max: MAX_WAYPOINTS}));
    const worldName = worlds[data.world] || String(data.world);
    const out = [];
    for (let i = 0; i < wps.length; i++) {
        const w = wps[i], n = i + 1;
        if (!w || typeof w !== 'object' || Array.isArray(w)) return err(tx('Wegpunkt {n} ist ungültig.', 'Waypoint {n} is invalid.', {n}));
        if (!isInt(w.road) || w.road < 0) return err(tx('Wegpunkt {n}: Straße ungültig.', 'Waypoint {n}: invalid road.', {n}));
        if (!isNum(w.rt) || w.rt < 0 || w.rt > 1) return err(tx('Wegpunkt {n}: Stelle auf der Straße ungültig.', 'Waypoint {n}: invalid position on the road.', {n}));
        for (const k of ['x', 'z'])
            if (w[k] != null && (!isNum(w[k]) || Math.abs(w[k]) > MAX_COORD)) return err(tx('Wegpunkt {n}: Koordinate ungültig.', 'Waypoint {n}: invalid coordinate.', {n}));
        if (!hasRoad(data.world, w.road))
            return err(tx('Wegpunkt {n}: Straße {r} gibt es in {w} nicht.', 'Waypoint {n}: road {r} does not exist in {w}.', {n, r: w.road, w: worldName}));
        out.push({road: w.road, rt: w.rt, x: Math.round(w.x || 0), z: Math.round(w.z || 0)});
    }
    return {route: {name, world: data.world, sport: data.sport === 'run' ? 'run' : 'ride', loop: !!data.loop, waypoints: out}};
}
