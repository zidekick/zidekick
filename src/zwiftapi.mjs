// Nur lesender Zugriff auf Zwifts (inoffizielle) API: Anmeldung, eigenes Profil, eigene Live-Position.
// Es wird nichts an Zwift gesendet außer Anmeldung und Abfragen.
import fs from 'node:fs';
import path from 'node:path';

const AUTH_HOST = 'secure.zwift.com';
const API_HOST = 'us-or-rly101.zwift.com';
const TOKEN_PATH = '/auth/realms/zwift/protocol/openid-connect/token';
const HEADERS = {
    'Platform': 'OSX',
    'Source': 'Game Client',
    'User-Agent': 'CNL/3.44.0 (Darwin Kernel 23.2.0) zwift/1.0.122968 game/1.54.0 curl/8.4.0',
};

// Minimaler Protobuf-Leser für die PlayerState-Nachricht (nur Felder, die wir anzeigen).
export function decodePlayerState(buf) {
    const f = {};
    let p = 0;
    const varint = () => {
        let v = 0n, shift = 0n;
        for (;;) {
            const b = buf[p++];
            v |= BigInt(b & 0x7f) << shift;
            if (!(b & 0x80)) break;
            shift += 7n;
        }
        return v;
    };
    while (p < buf.length) {
        const key = Number(varint());
        const field = key >>> 3, wire = key & 7;
        if (wire === 0) f[field] = varint();
        else if (wire === 5) { f[field] = buf.readFloatLE(p); p += 4; }
        else if (wire === 1) { f[field] = buf.readDoubleLE(p); p += 8; }
        else if (wire === 2) { const len = Number(varint()); p += len; }
        else break;
    }
    const int = n => f[n] == null ? null : Number(BigInt.asIntN(64, BigInt(f[n])));
    const flags1 = int(19) ?? 0, flags2 = int(20) ?? 0;
    const roadTimeRaw = int(4);
    return {
        athleteId: int(1),
        // Zeitpunkt der Messung: Zwifts "Weltzeit" zählt Millisekunden seit dem 22.10.2014.
        measuredAt: f[2] == null ? null : Number(f[2]) + 1414016074400,
        distance: int(3),                                  // m seit Start der Aktivität
        roadTime: roadTimeRaw == null ? null : (roadTimeRaw - 5000) / 1e6, // 0..1 entlang der Straße
        laps: int(5),
        speed: (int(6) ?? 0) / 1e6,                        // km/h
        // Trittfrequenz: Zwift sendet Mikrohertz (Umdrehungen pro Sekunde · 10^6); ohne Sensor 0
        cadence: f[9] == null ? null : Math.round(int(9) * 60 / 1e6),
        draft: int(10),                                    // Windschatten, Rohwert (Einheit ungeprüft)
        heartrate: int(11),
        power: int(12),
        climbing: int(15),
        time: int(16),
        forward: !!(flags1 & 0b100),
        roadId: (flags2 >>> 8) & 0xffff,
        x: f[25] ?? null,                                  // cm, Weltkoordinaten
        altitude: f[26] ?? null,
        z: f[27] ?? null,                                  // zweite horizontale Achse
        courseId: int(35),
        routeCheckpointIndex: int(36),
        routeDecisionIndex: int(37),
        routeId: f[43] ? null : (int(39) ? int(39) >>> 0 : null),
        portal: !!f[43],
    };
}

export class ZwiftAPI {
    constructor(tokenFile) {
        this.tokenFile = tokenFile;
        this.token = null;      // {access_token, refresh_token, expires_at, refresh_expires_at}
        this.profile = null;
        try {
            const saved = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
            if (saved.refresh_token && saved.refresh_expires_at > Date.now()) {
                this.token = {...saved, access_token: null, expires_at: 0};
            }
        } catch { /* noch nie angemeldet */ }
    }

    get loggedIn() { return !!this.token; }

    async _tokenRequest(params) {
        const r = await fetch(`https://${AUTH_HOST}${TOKEN_PATH}`, {
            method: 'POST',
            headers: {...HEADERS, 'Accept': 'application/json'},
            body: new URLSearchParams({client_id: 'Zwift Game Client', ...params}),
            signal: AbortSignal.timeout(20000),
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok || !body.access_token) {
            const e = new Error(body.error_description || `Anmeldung fehlgeschlagen (HTTP ${r.status})`);
            e.status = r.status;
            throw e;
        }
        const now = Date.now();
        this.token = {
            access_token: body.access_token,
            refresh_token: body.refresh_token,
            expires_at: now + body.expires_in * 1000,
            refresh_expires_at: now + body.refresh_expires_in * 1000,
        };
        // Gespeichert wird nur das Erneuerungs-Token, nie das Passwort.
        fs.mkdirSync(path.dirname(this.tokenFile), {recursive: true});
        fs.writeFileSync(this.tokenFile, JSON.stringify({
            refresh_token: this.token.refresh_token,
            refresh_expires_at: this.token.refresh_expires_at,
        }));
    }

    async login(username, password) {
        await this._tokenRequest({grant_type: 'password', username, password});
        this.profile = null;
        return await this.getProfile();
    }

    logout() {
        this.token = null;
        this.profile = null;
        try { fs.unlinkSync(this.tokenFile); } catch { /* nichts gespeichert */ }
    }

    async _ensureToken() {
        if (!this.token) throw Object.assign(new Error('Nicht angemeldet'), {status: 401});
        if (this.token.access_token && this.token.expires_at - 60000 > Date.now()) return;
        if (!this._refreshing) {
            this._refreshing = this._tokenRequest({grant_type: 'refresh_token', refresh_token: this.token.refresh_token})
                .catch(e => {
                    if (e.status === 400 || e.status === 401) {
                        console.warn(`Zwift hat die gespeicherte Anmeldung abgelehnt (HTTP ${e.status}: ${e.message}) – bitte in der Steuerung neu anmelden.`);
                        this.logout();
                    }
                    throw e;
                })
                .finally(() => { this._refreshing = null; });
        }
        await this._refreshing;
    }

    async _get(urn, accept) {
        await this._ensureToken();
        const r = await fetch(`https://${API_HOST}${urn}`, {
            headers: {...HEADERS, 'Accept': accept, 'Authorization': `Bearer ${this.token.access_token}`},
            signal: AbortSignal.timeout(10000),
        });
        if (r.status === 401) this.token.expires_at = 0; // beim nächsten Aufruf erneuern
        return r;
    }

    // Eigenes Profil (nur lesend). Gewicht (Gramm) und FTP (Watt) für W/kg und % FTP; alle 10 Minuten
    // neu gelesen, damit eine Änderung in Zwift ankommt. Klappt das nicht, bleibt das alte Profil.
    async getProfile() {
        if (this.profile && Date.now() - this.profile.at < 600000) return this.profile;
        let r;
        try { r = await this._get('/api/profiles/me', 'application/json'); }
        catch (e) { if (this.profile) return this.profile; throw e; }
        if (!r.ok) {
            if (this.profile) return this.profile;
            throw Object.assign(new Error(`Profil nicht lesbar (HTTP ${r.status})`), {status: r.status});
        }
        const p = await r.json();
        this.profile = {id: p.id, firstName: p.firstName, lastName: p.lastName, at: Date.now(),
            weight: p.weight > 0 ? p.weight / 1000 : null, ftp: p.ftp > 0 ? p.ftp : null};
        return this.profile;
    }

    // Zwifts Spielkatalog (nur lesend): Darin stehen genau die Routen, die Zwifts Routenauswahl
    // anbietet, mit "publicEventsOnly" für Routen, die nur in Events gefahren werden.
    async getGameInfo() {
        const r = await this._get('/api/game_info', 'application/json');
        if (!r.ok) throw Object.assign(new Error(`Spielkatalog nicht lesbar (HTTP ${r.status})`), {status: r.status});
        return r.json();
    }

    // Liefert null, wenn man gerade nicht in einer Zwift-Welt unterwegs ist.
    async getMyState() {
        const me = await this.getProfile();
        const r = await this._get(`/relay/worlds/1/players/${me.id}`, 'application/x-protobuf-lite');
        if (r.status === 404) return null;
        if (!r.ok) throw Object.assign(new Error(`Position nicht lesbar (HTTP ${r.status})`), {status: r.status});
        return decodePlayerState(Buffer.from(await r.arrayBuffer()));
    }
}
