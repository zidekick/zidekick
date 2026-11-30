// Sortierung der eigenen Routen, gemeinsam für Planer und Steuerung (gleiche Wahl, gemerkt im Browser).
// Felder: zuletzt gespeichert, Name, Länge, Höhenmeter, Steilheit (Hm/km), Welt.
'use strict';
window.ownSort = function ownSort({select, dirBtn, tx, worldName = w => String(w), onChange}) {
    // Erste Richtung je Feld: Neueste zuerst, sonst A–Z bzw. vom kleinsten Wert an
    const DEFAULT_DESC = {saved: true, name: false, distance: false, ascent: false, steep: false, world: false};
    const LABELS = {saved: ['Zuletzt gespeichert', 'Last saved'], name: ['Name', 'Name'], distance: ['Länge', 'Distance'],
        ascent: ['Höhenmeter', 'Elevation'], steep: ['Steilheit (Hm/km)', 'Steepness (m/km)'], world: ['Welt', 'World']};
    let by = 'saved', desc = true;
    try { const s = JSON.parse(localStorage.getItem('planMineSort') || 'null'); if (s && s.by in DEFAULT_DESC) { by = s.by; desc = !!s.desc; } } catch {}
    select.textContent = '';
    for (const [v, [de, en]] of Object.entries(LABELS)) { const o = document.createElement('option'); o.value = v; o.textContent = tx(de, en); select.append(o); }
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
