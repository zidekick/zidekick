// Climb Portal: Zwifts Portal-Straßen (assets\Worlds\roads.wad) als Auf- und Abfahrt-Routen.
// Geprüft an der Testfahrt vom 07.12.2026 (Col du Télégraphe aus Frankreich): Zwift meldet im Portal
// die Stelle auf der Portal-Straße und Koordinaten relativ zu deren erstem Stützpunkt.
// Ohne Zwift-Installation übersprungen.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import {ROOT, readRows, checker} from './replay.mjs';
import {portalRoads, portalRoute, portalHash, isPortalHash} from '../src/portal.mjs';
import {roadAt} from '../src/worldroads.mjs';

const {check, report} = checker('Climb Portal');
const roads = portalRoads();
if (!roads.size) {
    console.log('Climb Portal: Zwift-Installation nicht gefunden, übersprungen.');
    process.exit(0);
}
check(roads.size >= 50, 'mindestens 50 Portal-Straßen', String(roads.size));
const tel = roads.get(10054);
check(tel?.name === 'Col du Télégraphe', 'Straße 10054 ist der Col du Télégraphe', tel?.name);

const up = portalRoute(10054);
const lenKm = up.lap.length / 1e5, ys = up.lap.y, gain = (Math.max(...ys) - ys[0]) / 100;
console.log(`Auffahrt ${up.name}: ${lenKm.toFixed(2)} km, ${gain.toFixed(0)} Hm`);
check(lenKm > 10.5 && lenKm < 12.5, 'Auffahrt 10,5–12,5 km', lenKm.toFixed(2));
check(gain > 800 && gain < 900, 'Auffahrt 800–900 Hm', gain.toFixed(0));
check(up.lap.fwd.every(f => f === true), 'Auffahrt vorwärts');
check(up.hash === portalHash(10054) && up.portal === true && up.world === 10054, 'Auffahrt: Kennung, Portal, Welt');

const down = portalRoute(10054, true);
check(Math.abs(down.lap.length / up.lap.length - 1) < 0.01, 'Abfahrt so lang wie Auffahrt', (down.lap.length / 1e5).toFixed(2));
check(down.lap.fwd.every(f => f === false), 'Abfahrt rückwärts');
check(down.hash === portalHash(10054, true) && down.hash !== up.hash, 'Abfahrt: eigene Kennung');
check(portalRoute(99999) === null, 'unbekannte Portal-Straße: null');

// Live-Koordinaten = Straßenpunkt minus erster Stützpunkt (± Fahrspur)
let worst = 0, n = 0;
for (const row of readRows(path.join(ROOT, 'test', 'daten', 'portal-telegraphe.jsonl'))) {
    const s = row.state;
    if (!s?.portal || s.roadId !== 10054) continue;
    const p = roadAt(tel.rd, s.roadTime);
    worst = Math.max(worst, Math.hypot(p.x - tel.origin[0] - s.x, p.z - tel.origin[2] - s.z));
    n++;
}
console.log(`Testfahrt: ${n} Portal-Messungen, größte Abweichung ${(worst / 100).toFixed(1)} m`);
check(n > 50 && worst <= 500, 'Live-Position passt auf die Portal-Straße (≤ 5 m)', `${(worst / 100).toFixed(1)} m`);

// OSM-Karte (karten/portal): auf Zwifts Kurve gelegt, verfälschte Strecke abgelehnt, ohne Datei keine Karte
const {loadOsm, fitPortal, portalNetwork, portalTerrain, portalLand, portalMapRot} = await import('../src/portalmap.mjs');
// die Karte selbst ist gezogen (warp); die Prüfungen hier gehen von der starren Fassung aus
const osmFile = loadOsm(10054), osm = osmFile && {...osmFile, warp: undefined};
check(!!osm, 'OSM-Datei für den Télégraphe vorhanden');
if (osm) {
    const f = fitPortal(up, osm);
    console.log(`OSM-Anpassung Télégraphe: ${f ? `${(f.rms / 100).toFixed(1)} m, Maßstab ${f.scale.toFixed(3)}${f.mirror ? ', gespiegelt' : ''}` : 'passt nicht'}`);
    check(f && f.rms < 3000 && f.scale > 0.95 && f.scale < 1.05, 'OSM-Strecke passt auf Zwifts Kurve');
    const bad = {...osm, route: osm.route.map((v, i) => i % 2 ? v : Math.round(v * 0.6))};
    check(fitPortal(up, bad) === null, 'verzerrte OSM-Strecke wird abgelehnt');
    // Zwifts x/z sind gegenüber Ost/Nord gespiegelt; eine ungespiegelt passende Strecke ist die falsche Straße
    const flip = {...osm, route: osm.route.map((v, i) => i % 2 ? -v : v)};
    check(f?.mirror === true && fitPortal(up, flip) === null, 'nur gespiegelte Anpassung (Zwifts Händigkeit)');
    // Gummituch: Zwift hat manche Anstiege nur ungefähr nachgebaut. Ist die Karte dafür markiert (warp), wird
    // die echte Straße auf Zwifts Linie gezogen und die Umgebung mitgenommen – hier mit 600 m Beule.
    const bump = (v, i, a) => { if (i % 2) return v; const k = i / a.length; return k > 0.3 && k < 0.7 ? Math.round(v + 600 * Math.sin((k - 0.3) / 0.4 * Math.PI)) : v; };
    const bent = {...osm, route: osm.route.map(bump)};
    check(fitPortal(up, bent) === null, 'verbogene Strecke ohne warp-Markierung abgelehnt');
    const fw = fitPortal(up, {...bent, warp: true});
    check(fw && fw.warp && fw.rms < 1500, 'verbogene Strecke mit warp auf Zwifts Linie gezogen', fw && `${(fw.rms / 100).toFixed(1)} m (vorher ${(fw.rmsRigid / 100).toFixed(0)} m)`);
    check(fitPortal(up, {...flip, warp: true}) === null, 'warp nimmt trotzdem nur Zwifts Händigkeit');
    const small = {...osm, route: osm.route.map(v => Math.round(v * 0.6)), warp: true};
    check(fitPortal(up, small) === null, 'warp lehnt zu kurze Strecke ab (60 %)');
    // die mitgelieferte Karte ist gezogen und liegt danach eng auf Zwifts Linie
    const fFile = fitPortal(up, osmFile);
    check(osmFile.warp === true && fFile?.warp && fFile.rms < 1500, 'gezogene Télégraphe-Karte angenommen', fFile && `${(fFile.rms / 100).toFixed(1)} m`);
    // Karten nur übers Höhenprofil (basis 'profil', ohne andere Straßen) dürfen mehr Rest haben: Norton Summit
    // liegt mit rund 19 m darüber der normalen Grenze von 15 m
    const norton = loadOsm(10039), upN = portalRoute(10039);
    if (norton?.basis === 'profil' && upN) {
        const fn = fitPortal(upN, norton);
        check(fn && fn.rms > 1500 && fn.rms <= 3000, 'Profilkarte mit Rest über 15 m angenommen', fn && `${(fn.rms / 100).toFixed(1)} m`);
        check(fitPortal(upN, {...norton, basis: undefined}) === null, 'dieselbe Strecke als normale warp-Karte abgelehnt');
    }
    {
        const {setPortalMapDir} = await import('../src/portalmap.mjs');
        const {polyIndex} = await import('../src/portalfit.mjs');
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-portal-'));
        fs.writeFileSync(path.join(tmp, '10054.json.gz'), zlib.gzipSync(JSON.stringify({...bent, warp: true})));
        setPortalMapDir(tmp);
        const wn = portalNetwork(10054), wt = portalTerrain(10054);
        const nearZw = polyIndex(up.lap.x.map((x, i) => [x / 100, up.lap.z[i] / 100]));
        // Gipfel-Beschriftung des Télégraphe liegt nach dem Ziehen nahe an Zwifts Gipfel
        const top = wt?.labels.find(l => /Télégraphe/.test(l.name));
        check(wn?.warped === true && wn.lines.length > 100, 'gezogene Karte: Straßen da, als angepasst gekennzeichnet');
        check(top && nearZw(top.x / 100, top.z / 100, 2000).d < 300, 'gezogene Karte: Télégraphe-Gipfel an Zwifts Linie', top && `${nearZw(top.x / 100, top.z / 100, 2000).d.toFixed(0)} m`);
        setPortalMapDir(path.join(ROOT, 'karten', 'portal'));
        fs.rmSync(tmp, {recursive: true, force: true});
    }
    const t = portalTerrain(10054), net = portalNetwork(10054), land = portalLand(10054), rot = portalMapRot(10054);
    check(t && t.nx * t.nz < 4e6 && t.land, 'Landraster Télégraphe', t && `${t.nx}×${t.nz}`);
    check(land && land.length > 1000, 'Landraster gepackt');
    check(net && net.lines.length > 100 && net.attribution, 'OSM-Straßen Télégraphe', net && String(net.lines.length));
    // OSM-Straßen entlang von Zwifts Linie sind ausgeblendet (sonst liegt die OSM-Fassung des Anstiegs versetzt daneben)
    const {polyIndex} = await import('../src/portalfit.mjs');
    const nearZw = polyIndex(up.lap.x.map((x, i) => [x / 100, up.lap.z[i] / 100]));
    let along = 0, segs = 0;
    for (const l of net.lines) for (let i = 0; i + 3 < l.length; i += 2) {
        segs++;
        const mx = (l[i] + l[i + 2]) / 200, mz = (l[i + 1] + l[i + 3]) / 200;
        if (nearZw(l[i] / 100, l[i + 1] / 100).d < 25 && nearZw(l[i + 2] / 100, l[i + 3] / 100).d < 25 && nearZw(mx, mz).d < 25) along++;
    }
    check(along === 0, 'keine OSM-Straße entlang von Zwifts Linie', `${along} von ${segs} Abschnitten`);
    // Ausrichtung: Der Col du Télégraphe liegt südwestlich von Saint-Michel-de-Maurienne. Zwifts Weg vom
    // Start zum Gipfel muss nach der Drehung fürs Navi nach links (Westen) und unten (Süden) zeigen.
    check(rot && Math.abs(Math.hypot(rot[0], rot[1]) - 1) < 1e-3, 'Ausrichtung ist eine reine Drehung/Spiegelung');
    const dx = up.lap.x.at(-1) - up.lap.x[0], dz = up.lap.z.at(-1) - up.lap.z[0];
    const px = rot[0] * dx + rot[1] * dz, py = rot[2] * dx + rot[3] * dz;
    check(px < 0 && py > 0, 'Karte nach Norden ausgerichtet (Gipfel südwestlich vom Start)', `${Math.round(px / 100)}, ${Math.round(py / 100)} m`);
}
check(portalNetwork(10000) === null && portalTerrain(10000) === null, 'Anstieg ohne OSM-Datei: keine Karte');

// Gummituch für sich: Linie mit Beule auf die gerade Linie ziehen; weit weg bewegt sich (fast) nichts
{
    const {matchLines, warpField} = await import('../src/portalfit.mjs');
    const A = Array.from({length: 101}, (_, i) => [i * 50, 0]);                              // 5 km gerade
    const B = A.map(([x]) => [x, x > 1500 && x < 3500 ? 300 * Math.sin((x - 1500) / 2000 * Math.PI) : 0]);
    const {src, dst} = matchLines(A, B);
    const warp = warpField(src, dst);
    const worst = Math.max(...B.map(p => Math.abs(warp(p)[1])));
    check(worst < 10, 'Gummituch: Beule landet auf der Linie', `${worst.toFixed(1)} m`);
    const far = warp([2500, 6000]);
    check(Math.hypot(far[0] - 2500, far[1] - 6000) < 30, 'Gummituch: 6 km entfernt kaum bewegt', `${Math.hypot(far[0] - 2500, far[1] - 6000).toFixed(1)} m`);
    const C = B.slice(20, 81);                                                                 // nur 3 km der echten Strecke
    const m2 = matchLines(A, C);
    check(Math.abs(m2.dst[0][0] - 1000) < 60 && Math.abs(m2.dst.at(-1)[0] - 4000) < 60, 'Gummituch: kürzere Strecke landet an der richtigen Stelle',
        `${m2.dst[0][0].toFixed(0)}–${m2.dst.at(-1)[0].toFixed(0)} m`);
}

check(portalHash(10054) === 9000020108, 'portalHash(10054)', String(portalHash(10054)));
check(isPortalHash(9000020108) && !isPortalHash(4149936043) && !isPortalHash(1e10 + 5), 'isPortalHash');
report();
