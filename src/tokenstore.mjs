// Ablage des Erneuerungs-Tokens (token.json im Datenordner). Das Passwort wird nie gespeichert.
//   Windows:      mit DPAPI verschlüsselt; nur dasselbe Windows-Konto auf demselben PC kann es lesen.
//                 Schützt die Datei in Backups, auf kopierten Ordnern und ausgebauten Platten, nicht
//                 vor Programmen, die unter demselben Windows-Konto laufen.
//   macOS, Linux: unverschlüsselt, aber nur für den eigenen Benutzer lesbar (Rechte 600).
// Bis 0.7.1 lag es auch unter Windows im Klartext; solche Dateien werden beim Lesen umgestellt.
// Klappt das Verschlüsseln nicht, wird nie Klartext geschrieben: Dann gilt die Anmeldung bis zum Beenden.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

// Nur .NET, keine Cmdlets: Deren Module findet Windows PowerShell nicht immer (z. B. Start aus
// PowerShell 7). Der Inhalt geht über stdin, damit er nicht in der Prozessliste steht.
const script = verb => `$ErrorActionPreference='Stop';[void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a');`
    + `$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());`
    + `[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}($b,$null,'CurrentUser')))`;
function dpapi(verb, base64) {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const run = () => execFileSync(exe, ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', script(verb)],
        {input: base64, encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['pipe', 'pipe', 'ignore']}).trim();
    let out;
    try { out = run(); } catch { out = run(); } // gleich nach dem PC-Start kann der erste Versuch zu lange dauern
    if (!out) throw new Error('keine Antwort von DPAPI');
    return out;
}
export const windowsCrypt = {
    protect: text => dpapi('Protect', Buffer.from(text, 'utf8').toString('base64')),
    unprotect: data => Buffer.from(dpapi('Unprotect', data), 'base64').toString('utf8'),
};
const systemCrypt = process.platform === 'win32' ? windowsCrypt : null;

// Erst daneben schreiben, dann umbenennen: Ein Abbruch lässt die alte Datei heil.
function write(file, data) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const tmp = file + '.neu';
    fs.rmSync(tmp, {force: true}); // sonst behielte eine liegen gebliebene Datei ihre Rechte
    fs.writeFileSync(tmp, JSON.stringify(data), {mode: 0o600});
    fs.renameSync(tmp, file);
}

// token: {refresh_token, refresh_expires_at}. Liefert false, wenn es nicht gespeichert werden konnte.
export function saveToken(file, {refresh_token, refresh_expires_at}, crypt = systemCrypt) {
    try {
        write(file, crypt ? {protected: 'dpapi', data: crypt.protect(refresh_token), refresh_expires_at} : {refresh_token, refresh_expires_at});
        return true;
    } catch {
        // Ohne Einzelheiten: Fehlermeldungen von Prozessen können Eingaben enthalten
        console.warn('Anmeldung konnte nicht gespeichert werden. Sie gilt, bis ZIDEKICK beendet wird.');
        return false;
    }
}

// Liefert {refresh_token, refresh_expires_at} oder null (nichts da, abgelaufen, nicht lesbar)
export function loadToken(file, crypt = systemCrypt) {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } // noch nie angemeldet
    if (!(saved?.refresh_expires_at > Date.now())) return null;
    const {refresh_expires_at} = saved;
    if (saved.protected) {
        try {
            if (saved.protected !== 'dpapi' || !crypt) throw new Error();
            return {refresh_token: crypt.unprotect(saved.data), refresh_expires_at};
        } catch {
            console.warn('Die gespeicherte Anmeldung ist hier nicht lesbar (anderer PC oder anderes Benutzerkonto?) – bitte in der Steuerung neu anmelden.');
            return null;
        }
    }
    if (!saved.refresh_token) return null;
    const token = {refresh_token: saved.refresh_token, refresh_expires_at};
    if (crypt) { if (saveToken(file, token, crypt)) console.log('Gespeicherte Anmeldung ist jetzt verschlüsselt.'); }
    else try { fs.chmodSync(file, 0o600); } catch { /* z. B. Laufwerk ohne Rechte */ }
    return token;
}
