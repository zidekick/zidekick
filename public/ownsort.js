// Sortierung und Filter (Welt, Länge) der eigenen Routen, gemeinsam für Planer und Steuerung (gleiche Wahl, gemerkt im Browser).
// Felder: zuletzt gespeichert, Name, Länge, Höhenmeter, Steilheit (Hm/km), Welt.
// Einheiten wie eingestellt (einheiten.js, vorher geladen).
'use strict';
window.ownSort = function ownSort({select, dirBtn, tx, worldName = w => String(w), onChange}) {
    // Erste Richtung je Feld: Neueste zuerst, sonst A–Z bzw. vom kleinsten Wert an
    const DEFAULT_DESC = {saved: true, name: false, distance: false, ascent: false, steep: false, world: false};
    const LABELS = {saved: tx('Zuletzt gespeichert', 'Last saved'), name: tx('Name', 'Name'), distance: tx('Länge', 'Distance'),
        ascent: tx('Höhenmeter', 'Elevation'), steep: tx('Steilheit ({u})', 'Steepness ({u})', {u: window.zkUnits.imperial ? 'ft/mi' : tx('Hm/km', 'm/km')}), world: tx('Welt', 'World')};
    let by = 'saved', desc = true;
    try { const s = JSON.parse(localStorage.getItem('planMineSort') || 'null'); if (s && s.by in DEFAULT_DESC) { by = s.by; desc = !!s.desc; } } catch {}
    select.textContent = '';
    for (const [v, label] of Object.entries(LABELS)) { const o = document.createElement('option'); o.value = v; o.textContent = label; select.append(o); }
    dirBtn.setAttribute('aria-label', tx('Reihenfolge umkehren', 'Reverse order'));
    function ui() {
        select.value = by;
        const abc = by === 'name' || by === 'world' ? (desc ? 'Z–A' : 'A–Z') : '';
        dirBtn.textContent = abc || (desc ? '↓' : '↑');
        dirBtn.title = by === 'saved' ? (desc ? tx('Neueste zuerst', 'Newest first') : tx('Älteste zuerst', 'Oldest first'))
            : abc || (desc ? tx('Größte zuerst', 'Largest first') : tx('Kleinste zuerst', 'Smallest first'));
        try { localStorage.setItem('planMineSort', JSON.stringify({by, desc})); } catch {}
    }
    select.addEventListener('change', () => { by = select.value; desc = DEFAULT_DESC[by]; ui(); onChange(); });
    dirBtn.addEventListener('click', () => { desc = !desc; ui(); onChange(); });
    ui();
    const coll = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});
    const steep = r => r.distance ? r.ascent / r.distance : 0;
    return function compare(a, b) {
        let c = by === 'name' ? coll.compare(a.name, b.name)
            : by === 'world' ? coll.compare(worldName(a.world), worldName(b.world))
            : by === 'saved' ? (a.saved || '').localeCompare(b.saved || '')
            : by === 'steep' ? steep(a) - steep(b)
            : (a[by] || 0) - (b[by] || 0);
        if (desc) c = -c;
        return c || coll.compare(a.name, b.name);   // gleich lang/hoch: nach Name
    };
};

// Filter nach Welt und Länge. Zur Wahl steht nur, was es bei den eigenen Routen gibt; gibt es bei einem Filter
// nichts zu unterscheiden, bleibt er weg. Die Anzahl in Klammern berücksichtigt den jeweils anderen Filter.
window.ownFilter = function ownFilter({worldSelect, lengthSelect, row, tx, run = false, worldName = w => String(w), onChange}) {
    const UN = window.zkUnits, mi = UN.imperial;
    const STEPS = run ? (mi ? [0, 3, 6, 12, Infinity] : [0, 5, 10, 20, Infinity]) : (mi ? [0, 15, 30, 60, Infinity] : [0, 25, 50, 100, Infinity]);   // km bzw. mi
    const step = r => { const len = UN.dist(r.distance / 1e5); return String(Math.max(1, STEPS.findIndex(s => len <= s))); };
    const stepName = i => { const a = STEPS[i - 1], b = STEPS[i], u = ' ' + UN.DIST;
        return !a ? tx('bis {n}', 'up to {n}', {n: b + u}) : b === Infinity ? tx('über {n}', 'over {n}', {n: a + u}) : `${a}–${b}${u}`; };
    // Stufen von Rad und Laufen getrennt merken
    const facets = [
        {select: worldSelect, store: 'planMineWorld', of: r => String(r.world), label: worldName, all: tx('Alle Welten', 'All worlds'), order: (a, b) => worldName(a).localeCompare(worldName(b))},
        {select: lengthSelect, store: run ? 'planMineLengthRun' : 'planMineLength', of: step, label: stepName, all: tx('Alle Längen', 'All distances'), order: (a, b) => a - b},
    ];
    for (const f of facets) {
        f.value = '';   // '' = alle
        try { f.value = localStorage.getItem(f.store) || ''; } catch {}
        f.select.setAttribute('aria-label', f.all);
        f.select.addEventListener('change', () => {
            f.value = f.select.value;
            try { localStorage.setItem(f.store, f.value); } catch {}
            onChange();
        });
    }
    return function filter(list) {
        for (const f of facets) {
            f.keys = [...new Set(list.map(f.of))].sort(f.order);
            // Gemerkte Wahl ohne Routen (letzte gelöscht, andere Sportart): alle zeigen, die Wahl aber behalten
            f.on = f.keys.length > 1 && f.keys.includes(f.value) ? f.value : '';
        }
        const pass = (f, r) => !f.on || f.of(r) === f.on;
        facets.forEach((f, i) => {
            const rest = list.filter(r => pass(facets[1 - i], r));
            f.select.hidden = f.keys.length < 2;
            f.select.textContent = '';
            for (const k of ['', ...f.keys]) {
                const o = document.createElement('option'); o.value = k;
                o.textContent = k ? `${f.label(k)} (${rest.filter(r => f.of(r) === k).length})` : `${f.all} (${rest.length})`;
                f.select.append(o);
            }
            f.select.value = f.on;
        });
        row.hidden = facets.every(f => f.select.hidden);
        return list.filter(r => facets.every(f => pass(f, r)));
    };
};
