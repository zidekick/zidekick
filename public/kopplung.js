// Kopplung dieses Geräts mit ZIDEKICK (siehe src/pairing.mjs). Wird von jeder Seite zuerst geladen:
// - Merkt sich den Geräteschlüssel und schickt ihn bei jeder Anfrage an ZIDEKICK mit (Kopfzeile).
// - #koppeln=123456 in der Adresse (aus dem QR-Code der Steuerung): koppelt sofort.
// - #zk=<Schlüssel>: übernimmt den Schlüssel beim Wechsel von http zu https (eigener Speicher je Adresse).
// Beides verschwindet danach aus der Adresszeile. Der Teil nach # geht nie an den Server oder ins Protokoll.
(() => {
    const STORE = 'zidekick-key';
    const get = () => { try { return localStorage.getItem(STORE) || ''; } catch { return ''; } };
    const set = k => { try { k ? localStorage.setItem(STORE, k) : localStorage.removeItem(STORE); } catch { /* privater Modus */ } };

    const ownFetch = window.fetch.bind(window);
    window.fetch = (input, init = {}) => {
        const key = get();
        let same = false;
        try { same = new URL(typeof input === 'string' ? input : input.url, location.href).origin === location.origin; } catch { /* keine Adresse */ }
        if (key && same) {
            const headers = new Headers(init.headers || (typeof input === 'string' ? undefined : input.headers));
            headers.set('X-Zidekick-Key', key);
            init = {...init, headers};
        }
        return ownFetch(input, init);
    };

    // Code gegen Schlüssel tauschen; {ok} oder {ok: false, error}
    async function pair(code) {
        try {
            const r = await ownFetch('/api/koppeln', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({code: String(code)})});
            const j = await r.json().catch(() => ({}));
            if (r.ok && j.key) { set(j.key); return {ok: true}; }
            return {ok: false, error: j.error || ''};
        } catch { return {ok: false, error: ''}; }
    }

    const hash = new URLSearchParams(location.hash.slice(1));
    const code = hash.get('koppeln'), carried = hash.get('zk');
    if (carried) set(carried);
    hash.delete('koppeln'); hash.delete('zk');
    if (code || carried) history.replaceState(null, '', location.pathname + location.search + (hash.toString() ? '#' + hash : ''));

    window.zkPairing = {
        pair,
        key: get,
        forget: () => set(''),
        // Läuft gerade eine Kopplung aus dem QR-Code? Seiten warten darauf, bevor sie den Status zeigen.
        ready: code ? pair(code) : Promise.resolve(null),
    };
})();
