// Abbiegen und Wenden per Tipp: löst am Zwift-PC die Eingaben aus, die Zwift dafür kennt
// (Pfeiltasten links/rechts, unten = Wenden). Das ist die einzige Stelle, an der das Navi nicht nur
// liest: Es drückt eine Taste bzw. klickt, so als säße man selbst am PC. An Zwifts Server geht nichts.
// Ausgelöst wird nur, wenn Zwift das aktive Fenster ist; sonst landete die Eingabe in einem anderen
// Programm. Unter Windows und macOS verfügbar.
//
// Fährt man in Zwift eine Route, zeigt Zwift an Kreuzungen nur den Pfeil der Route; die anderen
// Abzweigungen erscheinen erst nach einem Mausklick auf diesen Pfeil, Pfeiltasten allein wirken
// dann nicht. Deshalb kann man dem Navi einmal zeigen, wo dieser Pfeil im Zwift-Fenster liegt
// (Mauszeiger darauf legen, im Navi "Position übernehmen"). Danach klickt das Navi beim Abbiegen
// erst dort hin und drückt dann die Pfeiltaste. Der Mauszeiger springt danach zurück.
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tx} from './i18n.mjs';

// Virtueller Tastencode, Scancode, Haltedauer in ms. Wenden verlangt in Zwift einen langen Druck.
const KEYS = {left: [37, 0x4b, 120], right: [39, 0x4d, 120], uturn: [40, 0x50, 2300]};

// Kleines Hilfsprogramm in PowerShell, das dauerhaft läuft und je Zeile einen Auftrag ausführt:
//   K vk scan halten [klickX klickY]   Taste drücken, vorher optional an relativer Stelle klicken
//   P                                  Mauszeiger relativ zum Zwift-Fenster melden
const HELPER = `
Add-Type -Namespace Navi -Name Win -MemberDefinition '
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
[StructLayout(LayoutKind.Sequential)] public struct PT { public int X, Y; }
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool GetClientRect(System.IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern bool ClientToScreen(System.IntPtr h, ref PT p);
[DllImport("user32.dll")] public static extern bool GetCursorPos(out PT p);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, System.UIntPtr e);
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'
function ZwiftRect($h) {
  $r = New-Object Navi.Win+RECT; [void][Navi.Win]::GetClientRect($h, [ref]$r)
  $o = New-Object Navi.Win+PT; [void][Navi.Win]::ClientToScreen($h, [ref]$o)
  return @($o.X, $o.Y, ($r.R - $r.L), ($r.B - $r.T))
}
[Console]::Out.WriteLine('ready')
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null) { break }
  $a = $l.Split(' ')
  if ($a[0] -eq 'P') {
    $z = Get-Process ZwiftApp -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $z) { [Console]::Out.WriteLine('no:') ; continue }
    $w = ZwiftRect $z.MainWindowHandle
    $c = New-Object Navi.Win+PT; [void][Navi.Win]::GetCursorPos([ref]$c)
    if ($w[2] -le 0 -or $w[3] -le 0) { [Console]::Out.WriteLine('no:'); continue }
    $rx = ($c.X - $w[0]) / $w[2]; $ry = ($c.Y - $w[1]) / $w[3]
    [Console]::Out.WriteLine(('pos:{0} {1}' -f $rx.ToString([Globalization.CultureInfo]::InvariantCulture), $ry.ToString([Globalization.CultureInfo]::InvariantCulture)))
    continue
  }
  $h = [Navi.Win]::GetForegroundWindow(); $p = 0
  [void][Navi.Win]::GetWindowThreadProcessId($h, [ref]$p)
  $n = (Get-Process -Id $p -ErrorAction SilentlyContinue).ProcessName
  if ($n -ne 'ZwiftApp') { [Console]::Out.WriteLine("no:$n"); continue }
  if ($a.Length -ge 6) {
    $w = ZwiftRect $h
    $x = [int]($w[0] + [double]::Parse($a[4], [Globalization.CultureInfo]::InvariantCulture) * $w[2])
    $y = [int]($w[1] + [double]::Parse($a[5], [Globalization.CultureInfo]::InvariantCulture) * $w[3])
    $old = New-Object Navi.Win+PT; [void][Navi.Win]::GetCursorPos([ref]$old)
    [void][Navi.Win]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 60
    [Navi.Win]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
    [Navi.Win]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
    [void][Navi.Win]::SetCursorPos($old.X, $old.Y)
    Start-Sleep -Milliseconds 350
  }
  [Navi.Win]::keybd_event([byte]$a[1], [byte]$a[2], 1, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds ([int]$a[3])
  [Navi.Win]::keybd_event([byte]$a[1], [byte]$a[2], 3, [UIntPtr]::Zero)
  [Console]::Out.WriteLine('ok')
}`;

// Ein App-Paket darf nie auf einen Compiler oder Helfer aus dem Suchpfad ausweichen.
export function macSteeringCommand(moduleURL = import.meta.url, executable = process.execPath, run = spawnSync) {
    const helpers = fileURLToPath(new URL('../../../Helpers/', moduleURL));
    if (executable === path.join(helpers, 'node')) {
        const helper = path.join(helpers, 'steer-macos');
        try { fs.accessSync(helper, fs.constants.X_OK); } catch { throw new Error('Missing bundled steering helper'); }
        return [helper, []];
    }
    const options = {stdio: 'ignore', timeout: 3000};
    if (run('/usr/bin/xcode-select', ['-p'], options).status !== 0 ||
        run('/usr/bin/xcrun', ['--find', 'swift'], options).status !== 0) return null;
    return ['/usr/bin/swift', [fileURLToPath(new URL('./steer-macos.swift', moduleURL))]];
}

export class Steer {
    constructor(configFile) {
        this.macCommand = process.platform === 'darwin' ? macSteeringCommand() : null;
        this.available = process.platform === 'win32' || !!this.macCommand;
        this.configFile = configFile;
        this.proc = null;
        this.waiting = [];
        this.busy = Promise.resolve();
        this.arrow = null; // Lage des Zwift-Routenpfeils im Fenster, {x, y} als Anteil 0..1
        try { this.arrow = JSON.parse(fs.readFileSync(configFile, 'utf8')).arrow || null; } catch { /* noch nicht eingerichtet */ }
    }

    _start() {
        if (this.proc) return;
        this.proc = this.macCommand
            ? spawn(...this.macCommand, {stdio: ['pipe', 'pipe', 'ignore']})
            : spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', HELPER],
                {stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true});
        this.proc.stdin.on('error', () => {});
        let buf = '';
        this.proc.stdout.on('data', d => {
            buf += d.toString();
            let i;
            while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i).trim();
                buf = buf.slice(i + 1);
                if (line === 'ready') { this.ready = true; continue; }
                this.waiting.shift()?.(line);
            }
        });
        const gone = () => { this.proc = null; this.ready = false; for (const w of this.waiting.splice(0)) w('error'); };
        this.proc.on('exit', gone);
        this.proc.on('error', gone);
    }

    // Einen Auftrag an den Helfer schicken, nacheinander abgearbeitet
    _run(cmd, timeoutMs) {
        const run = () => new Promise(resolve => {
            this._start();
            if (!this.proc) return resolve('error');
            const timer = setTimeout(() => finish('timeout'), timeoutMs);
            const finish = line => { clearTimeout(timer); resolve(line); };
            this.waiting.push(finish);
            this.proc.stdin.write(cmd + '\n');
        });
        this.busy = this.busy.then(run, run);
        return this.busy;
    }

    // dir: 'left' | 'right' | 'uturn'. Liefert {ok, reason}.
    // withClick: false = nur die Taste (Zwift zeigt die Abzweigungen schon an)
    async send(dir, {withClick = true, requestPermission = false} = {}) {
        const key = KEYS[dir];
        if (!this.available) return {ok: false, reason: tx('Abbiegen per Tipp ist auf diesem System nicht verfügbar.', 'Tap-to-turn is unavailable on this system.')};
        if (!key) return {ok: false, reason: tx('Unbekannte Richtung.', 'Unknown direction.')};
        // Links/rechts: zuerst auf den Routenpfeil klicken (falls eingerichtet), damit Zwift die Abzweigungen zeigt
        const click = withClick && dir !== 'uturn' && this.arrow ? ` ${this.arrow.x} ${this.arrow.y}` : '';
        // Nur eine manuell ausgelöste Eingabe darf den macOS-Dialog öffnen.
        const prompt = process.platform === 'darwin' && requestPermission ? ' prompt' : '';
        const line = await this._run(`K ${key.join(' ')}${click}${prompt}`, key[2] + (process.platform === 'darwin' ? 60000 : 8000));
        if (line === 'ok') return {ok: true, clicked: !!click};
        if (line.startsWith('permission:')) return {ok: false, reason: tx('Erlaube in den Systemeinstellungen die Bedienungshilfen für ZIDEKICK.', 'Allow Accessibility access for the app running ZIDEKICK in System Settings.')};
        if (line.startsWith('no:')) return {ok: false, fg: line.slice(3) || null, reason: tx('Zwift ist nicht das aktive Fenster am PC – dort einmal ins Zwift-Fenster klicken.', 'Zwift is not the active window on the PC – click into the Zwift window there once.')};
        return {ok: false, reason: tx('Tastendruck fehlgeschlagen.', 'Key press failed.')};
    }

    // Aktuelle Lage des Mauszeigers als Lage des Routenpfeils übernehmen
    async learnArrow() {
        if (!this.available) return {ok: false, reason: tx('Auf diesem System nicht verfügbar.', 'Unavailable on this system.')};
        const line = await this._run('P', process.platform === 'darwin' ? 60000 : 8000);
        const m = line.match(/^pos:([-\d.]+) ([-\d.]+)$/);
        if (!m) return {ok: false, reason: tx('Zwift-Fenster nicht gefunden. Läuft Zwift?', 'Zwift window not found. Is Zwift running?')};
        const x = +m[1], y = +m[2];
        if (x < 0 || x > 1 || y < 0 || y > 1) return {ok: false, reason: tx('Der Mauszeiger liegt nicht im Zwift-Fenster.', 'The mouse pointer is not inside the Zwift window.')};
        this.arrow = {x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4};
        this._save();
        return {ok: true, arrow: this.arrow};
    }

    forgetArrow() { this.arrow = null; this._save(); return {ok: true}; }

    _save() {
        try {
            fs.mkdirSync(path.dirname(this.configFile), {recursive: true});
            fs.writeFileSync(this.configFile, JSON.stringify({arrow: this.arrow}));
        } catch { /* nur eine Bequemlichkeit */ }
    }

    stop() { try { this.proc?.stdin.end(); } catch { /* läuft nicht */ } }
}
