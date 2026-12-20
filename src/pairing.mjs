// Kopplung von Handys und Tablets: Nur gekoppelte Geräte dürfen im Heimnetz etwas auslösen (Tasten in
// Zwift, Automatik, Routen ändern, Einstellungen). Ansehen darf die Karte jedes Gerät.
//
// Ablauf: Die Steuerung am Zwift-PC zeigt einen sechsstelligen Code (auch im QR-Code). Ein Gerät tauscht
// ihn einmal gegen einen eigenen, zufälligen Schlüssel, merkt sich diesen und schickt ihn bei jedem
// Befehl mit. Der Code gilt zehn Minuten und nur einmal. Nach fünf falschen Versuchen gibt es einen
// neuen Code und eine Minute Sperre, damit niemand im WLAN die Million Möglichkeiten durchprobiert.
//
// In data/kopplung.json stehen nur Prüfsummen der Schlüssel, nie die Schlüssel selbst.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {tx} from './i18n.mjs';

const CODE_MS = 10 * 60000, LOCK_MS = 60000, MAX_TRIES = 5, MAX_DEVICES = 50;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

export function deviceName(ua = '') {
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    if (/Android/.test(ua)) return 'Android';
    if (/Macintosh/.test(ua)) return 'Mac';
    if (/Windows/.test(ua)) return 'Windows';
    if (/Linux|CrOS/.test(ua)) return 'Linux';
    return tx('Gerät', 'Device');
}

export class Pairing {
    constructor(dir, {now = Date.now} = {}) {
        this.file = path.join(dir, 'kopplung.json');
        this.now = now;
        this.devices = [];
        try {
            const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            if (Array.isArray(d.devices)) this.devices = d.devices.filter(x => x && typeof x.id === 'string' && typeof x.hash === 'string');
        } catch { /* noch keine Geräte oder Datei kaputt */ }
        this.current = null; this.tries = 0; this.lockedUntil = 0;
    }

    save() {
        try { fs.writeFileSync(this.file, JSON.stringify({devices: this.devices}, null, 1)); } catch (e) { console.warn('Kopplung nicht gespeichert: ' + e.message); }
    }

    newCode() {
        this.current = {code: String(crypto.randomInt(0, 1000000)).padStart(6, '0'), expires: this.now() + CODE_MS};
        this.tries = 0;
    }

    // Aktueller Code für die Steuerung (am Zwift-PC)
    code() {
        if (!this.current || this.now() > this.current.expires) this.newCode();
        return {...this.current};
    }

    // Code gegen Geräteschlüssel tauschen
    pair(input, ua = '') {
        const now = this.now();
        if (now < this.lockedUntil) return {locked: true, error: tx('Zu viele falsche Codes. Bitte eine Minute warten und den neuen Code aus der Steuerung nehmen.',
            'Too many wrong codes. Please wait a minute and use the new code from the control page.')};
        const code = String(input ?? '').replace(/\s+/g, '');
        if (!this.current || now > this.current.expires || !/^\d{6}$/.test(code) || !crypto.timingSafeEqual(Buffer.from(code), Buffer.from(this.current.code))) {
            if (++this.tries >= MAX_TRIES) { this.lockedUntil = now + LOCK_MS; this.newCode(); }
            return {error: tx('Der Code stimmt nicht oder ist abgelaufen. Den aktuellen Code zeigt die Steuerung am Zwift-PC.',
                'The code is wrong or has expired. The control page on the Zwift PC shows the current code.')};
        }
        const key = crypto.randomBytes(32).toString('base64url');
        this.devices.push({id: crypto.randomBytes(6).toString('hex'), hash: sha(key), name: deviceName(String(ua)), created: now, lastSeen: now});
        if (this.devices.length > MAX_DEVICES) this.devices.splice(0, this.devices.length - MAX_DEVICES);
        this.save();
        this.newCode();
        return {key};
    }

    // Gehört der Schlüssel zu einem gekoppelten Gerät?
    check(key) {
        if (typeof key !== 'string' || key.length < 32 || key.length > 100) return false;
        const h = sha(key);
        const d = this.devices.find(x => x.hash === h);
        if (!d) return false;
        const now = this.now();
        // „Zuletzt gesehen“ höchstens alle zehn Minuten speichern
        if (now - (d.savedSeen || 0) > CODE_MS) { d.lastSeen = now; d.savedSeen = now; this.save(); } else d.lastSeen = now;
        return true;
    }

    list() {
        return this.devices.map(({id, name, created, lastSeen}) => ({id, name, created, lastSeen}));
    }

    // Ein Gerät (id) oder alle ('alle') entfernen; gibt die Zahl der entfernten Geräte zurück
    remove(id) {
        const n = this.devices.length;
        this.devices = id === 'alle' ? [] : this.devices.filter(d => d.id !== id);
        if (this.devices.length !== n) this.save();
        return n - this.devices.length;
    }
}
