// Liest Zwifts Log.txt mit (nur lesend) und meldet, welche Route gerade gewählt ist.
import fs from 'node:fs';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {TIMING} from './learn.mjs';

const ROUTE_SET = /RouteComputer route-set routeHash=(\d+) worldId=(\d+) route=\s*(.*?)\s*$/;
// Zwifts eigene Längenangaben zur gewählten Route in dieser Sitzung (Runde und Anfahrt, in cm).
const ROUTE_STATS = /Route stats: ([\d.]+)cm long with ([\d.]+)cm leadin/;
const INTERSECTION =/Current Lap: (\d+), .*Check Point Index: (\d+)/;

export class ZwiftLog extends EventEmitter {
    constructor(zwiftDataDir) {
        super();
        this.file = path.join(zwiftDataDir, 'Logs', 'Log.txt');
        this.pos = 0;
        this.rest = '';
        this.route = null; // {hash, world, name}
        this.completed = 0; // von Zwift gemeldete abgeschlossene Runden der laufenden Fahrt
        this.gear = null;   // aktueller Gang der virtuellen Schaltung {front, rear} (ab 0 gezählt)
        this.gears = null;  // Anzahl der Gänge {front, rear}
        this.turns = {};    // von Zwift gerade angebotene Abzweigungen {left_turn, straight, right_turn}
        this.lastFinish = null; // zuletzt gemeldetes Ziel einer Wertung (für „NEW PR!“)
    }

    // Angebotene Abzweigungen von links nach rechts, z. B. ['straight', 'right_turn']; leer = kein Abbiegefenster
    turnList() {
        return ['left_turn', 'straight', 'right_turn'].filter(k => this.turns[k]);
    }

    _line(line) {
        let m = line.match(ROUTE_SET);
        if (m) {
            this.routeLeft = false;
            const route = {hash: +m[1], world: +m[2], name: m[3]};
            if (!this.route || this.route.hash !== route.hash) {
                this.route = route;
                this.completed = 0;
                this.emit('route', route);
            }
            return;
        }
        m = line.match(ROUTE_STATS);
        if (m && this.route) {
            this.route.lapCm = +m[1];
            this.route.leadinCm = +m[2];
            return;
        }
        // Zwift hat seine Route aufgegeben (z. B. nach Wenden oder Abbiegen): freie Fahrt bis zur nächsten Route
        if (line.includes('[GameState] Leaving Route')) { this.routeLeft = true; return; }
        if (line.includes('GAME_LoadLevel')) { this.completed = 0; this.turns = {}; this.lastFinish = null; this.emit('session'); return; }
        if (line.includes('[Route] Route complete')) { this.completed++; return; }
        // Zwift nennt die Wertung beim Zieldurchlauf beim Namen ("hit finish line for Aqueduc KOM"),
        // eine Zeile später folgt die Messung mit der Kennung
        // Auch ohne Namen ("hit finish line for "): sonst bliebe der Name eines Rundenbogens ohne Messung
        // stehen und hinge an der nächsten, namenlosen Wertung
        m = line.match(/TimingArch: hit finish line for (.*?)\s*$/);
        if (m) { this.finishName = m[1] || null; return; }
        m = line.match(TIMING);
        if (m) {
            const name = this.finishName || null;
            this.emit('timing', {hash: m[1], worldTime: +m[2], seconds: +m[3], name});
            this.finishName = null;
            // Wertung für die Mitschrift: Ziel mit Zeit und, falls genannt, Ø Watt
            if (name) {
                const w = line.match(/avg watts ([\d.]+)/);
                this.lastFinish = {name, phase: 'finish', seconds: +m[3], ...(w ? {watts: +w[1]} : {})};
                this.emit('segment', this.lastFinish);
            }
            return;
        }
        // Start einer Wertung ("TimingArch: crossed arch start line Aqueduc KOM")
        m = line.match(/TimingArch: crossed arch start line (?:for )?(.+?)\s*$/);
        if (m) { this.lastFinish = null; this.emit('segment', {name: m[1], phase: 'start'}); return; }
        // Persönliche Bestzeit gilt dem zuletzt gemeldeten Ziel: dasselbe Ziel nochmals mit pr melden
        if (/Notable Moment: NEW PR/.test(line)) {
            if (this.lastFinish && !this.lastFinish.pr) { this.lastFinish.pr = true; this.emit('segment', this.lastFinish); }
            return;
        }
        // Virtuelle Schaltung: "Gearing: Shift 0-(15 -> 16)" bzw. zu Beginn "Gearing: 0-8"
        m = line.match(/Gearing: Shift (\d+)-\((\d+) -> (\d+)\)/) || line.match(/Gearing: (\d+)-()(\d+)\s*$/);
        if (m) { this.gear = {front: +m[1], rear: +m[3]}; return; }
        m = line.match(/Gearing: Front (\d+), Back (\d+)/);
        if (m) { this.gears = {front: +m[1], rear: +m[2]}; return; }
        if (/Disabled virtual shifting/.test(line)) { this.gear = null; return; }
        // Abzweig von Hand vorgemerkt (Pfeiltaste, auch während einer Route) und Zwifts Entscheidung
        // an der Kreuzung. Nur live gelesene Zeilen zählen, nicht die alten beim Start.
        // Zwift nennt die gewählte Richtung: LEFT, RIGHT oder STRAIGHT (geradeaus ist ebenfalls per ←/→ erreichbar)
        m = line.match(/Player manually selected a branch .*direction ([A-Z]+)/);
        if (m) {
            const dir = {LEFT: 'links', RIGHT: 'rechts', STRAIGHT: 'geradeaus'}[m[1]] || m[1].toLowerCase();
            if (this.live) this.branch = {dir, at: Date.now()};
            return;
        }
        m = line.match(/\[Branch Selector\] Chosen Branch Name: (.*?)\s*$/);
        if (m) { this.chosen = m[1]; return; }
        m = line.match(/\[Branch Selector\] Decision Method: (\w+)/);
        if (m) {
            if (this.live && this.branch && !this.branch.decided) Object.assign(this.branch, {decided: m[1], chosen: this.chosen, at: Date.now()});
            // Jede Entscheidung an einer Kreuzung (auch ohne Tastendruck), für die Prüfung der Automatik
            if (this.live) this.decision = {chosen: this.chosen, method: m[1], at: Date.now()};
            return;
        }
        // Abbiegefenster: Nur solange Zwift die Abzweigungen anbietet ("presentable"), wählen ← und →
        // eine Richtung. Sonst blättern dieselben Tasten in Zwifts blauer Aktionsleiste.
        m = line.match(/UserAction has changed: navigation:(left_turn|straight|right_turn) \(presentable=(true|false)\)/);
        if (m) { this.turns[m[1]] = m[2] === 'true'; return; }
        m = line.match(INTERSECTION);
        if (m) this.emit('intersection', {lap: +m[1], checkpoint: +m[2]});
        else if (line.includes('EndGameSession')) this.emit('end');
    }

    _read() {
        let size;
        try { size = fs.statSync(this.file).size; } catch { return; }
        if (size < this.pos) { this.pos = 0; this.rest = ''; this.route = null; this.turns = {}; } // Zwift neu gestartet: neues Log
        if (size === this.pos) return;
        const fd = fs.openSync(this.file, 'r');
        try {
            const buf = Buffer.alloc(size - this.pos);
            fs.readSync(fd, buf, 0, buf.length, this.pos);
            this.pos = size;
            const lines = (this.rest + buf.toString('utf8')).split(/\r?\n/);
            this.rest = lines.pop();
            for (const l of lines) this._line(l);
        } finally {
            fs.closeSync(fd);
        }
    }

    // Sofort nachlesen (z. B. um nach einem Tastendruck Zwifts Bestätigung abzuwarten)
    poll() { if (this.live) this._read(); }

    // Anderer Zwift-Ordner (in der Steuerung angegeben): das Log dort von vorn nachlesen, wie beim Start
    setDir(zwiftDataDir) {
        this.file = path.join(zwiftDataDir, 'Logs', 'Log.txt');
        this.pos = 0; this.rest = ''; this.route = null; this.turns = {};
        const live = this.live;
        this.live = false;
        this._read();
        this.live = live;
    }

    start(intervalMs = 1000) {
        this._read();
        this.live = true;
        this.timer = setInterval(() => this._read(), intervalMs);
        this.timer.unref?.();
    }
}
