// Eigene Kartenebene je Welt: Regionen (Farbgebung) und Beschriftungen.
// Die Lage wird nicht von Hand eingezeichnet, sondern aus Zwifts Routendaten abgeleitet:
// Eine Region liegt dort, wo die genannten Routen verlaufen. So stimmt sie mit dem Straßennetz
// überein, ohne fremde Kartengrafik zu übernehmen.
//
// biome: desert | jungle | volcano | forest | city
// routes: Routen, deren Verlauf die Region bildet; minus: Routen, deren Umgebung ausgenommen wird
// top: Beschriftung am höchsten Punkt der Route; start: Beschriftung am Rundenstart

import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import {LAND_DIR} from './landbuild.mjs';

const WATOPIA = {
    regions: [
        {name: 'Vulkan', biome: 'volcano', routes: ['Volcano Circuit']},
        {name: 'Fuego Flats', biome: 'desert', routes: ['Tempus Fugit']},
        {name: 'Titans Grove', biome: 'forest', routes: ['Sand And Sequoias'], minus: ['Tempus Fugit', 'Tick Tock']},
        {name: 'Maya-Dschungel', biome: 'jungle', routes: ['Jungle Circuit']},
        {name: 'Italian Villas', biome: 'city', routes: ['Italian Villas Circuit'], radius: 18000},
        {name: 'Südküste', routes: ['Going Coastal'], minus: ['Tempus Fugit', 'Tick Tock']},
        {name: 'Repack Ridge', routes: ['Repack Rush']},
    ],
    points: [
        {name: 'Downtown', biome: 'city', start: 'Flat Route', radius: 30000},
        {name: 'Alpe du Zwift', top: 'Road to Sky', peak: true},
        {name: 'Epic KOM', top: 'Mountain Route', peak: true},
        {name: 'The Grade', top: 'Oh Hill No', peak: true},
    ],
    underwater: 'Ocean Boulevard', // Beschriftung der Straßen unter dem Meeresspiegel
};

const LAYERS = {1: WATOPIA};

export function buildLayer(world, routes) {
    const def = LAYERS[world];
    const out = {anchors: [], labels: []};
    if (!def) { applyWorldData(world, out); return out; } // andere Welten: nur Landraster aus Zwifts Karte
    const byName = n => routes.find(r => r.name === n);
    const nearAny = (x, z, others) => others.some(o => {
        const t = o.low;
        for (let j = 0; j < t.x.length; j++) if (Math.hypot(t.x[j] - x, t.z[j] - z) < 30000) return true;
        return false;
    });
    for (const reg of def.regions) {
        const minus = (reg.minus || []).map(byName).filter(Boolean);
        let sx = 0, sz = 0, n = 0;
        for (const r of reg.routes.map(byName).filter(Boolean)) {
            const t = r.lap;
            for (let i = 0; i < t.x.length; i += 5) { // alle 50 m
                if (minus.length && nearAny(t.x[i], t.z[i], minus)) continue;
                sx += t.x[i]; sz += t.z[i]; n++;
                if (reg.biome) out.anchors.push({x: t.x[i], z: t.z[i], biome: reg.biome, r: reg.radius || 45000});
            }
        }
        if (n) out.labels.push({name: reg.name, x: Math.round(sx / n), z: Math.round(sz / n), kind: 'region'});
    }
    for (const p of def.points) {
        const r = byName(p.top || p.start);
        if (!r) continue;
        let i = 0;
        if (p.top) for (let k = 1; k < r.lap.y.length; k++) if (r.lap.y[k] > r.lap.y[i]) i = k;
        const x = r.lap.x[i], z = r.lap.z[i];
        if (p.biome) out.anchors.push({x, z, biome: p.biome, r: p.radius || 40000});
        out.labels.push({name: p.name, x: Math.round(x), z: Math.round(z), kind: p.peak ? 'peak' : 'region'});
    }
    out.underwater = def.underwater || null;
    applyWorldData(world, out);
    return out;
}

// Feines Landraster je Welt (data/land/worldN.json und worldN-land.gz). ZIDEKICK erzeugt es auf dem
// Rechner des Nutzers aus Zwifts Übersichtskarten (src/landbuild.mjs); es ist nicht Teil des Projekts.
//   land    Raster mit einer Klasse je Zelle: Meer, Wasser, Wiese, Wald, Strand, Wüste, Schnee, Fels, Ort.
// Übernommen ist nur, wo Land und Wasser liegen, nicht die Grafik; die Seite färbt die Klassen selbst ein.
// Fehlt das Raster (noch nicht erzeugt, keine Zwift-Installation), berechnet die Seite das Gelände
// wie bisher aus den Höhen der Straßen.
const fineLand = new Map(); // Welt -> entpacktes feines Landraster (einmal gelesen)
export function resetLand() { fineLand.clear(); }
function applyWorldData(world, out) {
    const data = (() => { try { return JSON.parse(fs.readFileSync(path.join(LAND_DIR, `world${world}.json`), 'utf8')); } catch { return null; } })();
    if (!data || !data.land || !data.land.file) return;
    if (!fineLand.has(world)) {
        try {
            const file = path.join(LAND_DIR, data.land.file);
            fineLand.set(world, {...data.land, cls: zlib.gunzipSync(fs.readFileSync(file)).toString('latin1'), path: file});
        } catch { fineLand.set(world, null); }
    }
    out.land = fineLand.get(world);
}
