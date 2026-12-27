import assert from 'node:assert/strict';
import {execFile, execFileSync, spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ROOT} from './replay.mjs';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {appendMacLog, macLogText} from '../src/background.mjs';
import {prepareMacData, userDataDir} from '../src/datadir.mjs';
import {Steer, macSteeringCommand} from '../src/steer.mjs';

if (process.platform !== 'darwin') {
    console.log('Native macOS tests skipped on this platform.');
    process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zidekick-macos-'));
try {
    const run = (cmd, args, options = {}) => execFileSync(cmd, args,
        {cwd: ROOT, encoding: 'utf8', timeout: 120000, ...options});
    const main = path.join(tmp, 'main.swift'), binary = path.join(tmp, 'tests');
    const compiler = ['swiftc', '-module-cache-path', process.env.SWIFT_MODULECACHE_PATH || path.join(tmp, 'modules')];
    // Bei mehreren Swift-Dateien muss der ausführbare Teil in main.swift stehen.
    fs.writeFileSync(main, ['src/steer-macos.swift', 'test/macos.swift']
        .map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n'));
    run('xcrun', [...compiler, '-D', 'STEERING_TEST',
        'packaging/macos/launcher.swift', main, '-o', binary]);
    const env = {...process.env, PORT: '12345'};
    console.log(run(binary, [tmp, path.join(ROOT, 'packaging/macos')], {env}).trim());

    // Dem echten Hilfsprogramm nur einen ungültigen Befehl schicken. Am Eingabeende muss es sich beenden.
    const helper = path.join(tmp, 'helper');
    run('xcrun', [...compiler, 'src/steer-macos.swift', '-o', helper]);
    assert.equal(run(helper, [], {input: 'invalid\n', timeout: 5000}), 'ready\nerror\n');
    const steer = new Steer(path.join(tmp, 'steer.json'));
    const commands = [];
    steer._run = async cmd => { commands.push(cmd); return 'permission:'; };
    await steer.send('left');
    await steer.send('uturn', {requestPermission: true});
    await steer.learnArrow();
    assert.deepEqual(commands, ['K 37 75 120', 'K 40 80 2300 prompt', 'P']);

    // Ohne Entwicklerwerkzeuge bleibt der Start aus dem Quellcode rein lesend. Die App nutzt nur den mitgelieferten Helfer.
    assert.equal(macSteeringCommand(import.meta.url, process.execPath, () => ({status: 1})), null);
    const contents = path.join(tmp, 'Test Package.app/Contents'), helpers = path.join(contents, 'Helpers');
    fs.mkdirSync(helpers, {recursive: true});
    const moduleURL = pathToFileURL(path.join(contents, 'Resources/app/src/steer.mjs'));
    const bundled = () => macSteeringCommand(moduleURL, path.join(helpers, 'node'), () => assert.fail('compiler probe'));
    assert.throws(bundled, /Missing bundled/);
    fs.copyFileSync(helper, path.join(helpers, 'steer-macos'));
    assert.deepEqual(bundled(), [path.join(helpers, 'steer-macos'), []]);

    // Die Argumente des Startskripts prüfen, ohne den Browser zu öffnen.
    fs.mkdirSync(path.join(tmp, 'src'));
    fs.copyFileSync(path.join(ROOT, 'Start ZIDEKICK.command'), path.join(tmp, 'start.command'));
    for (const lang of ['de', 'en', 'es', 'fr', 'it']) {
        const dir = `packaging/macos/${lang}.lproj`;
        fs.cpSync(path.join(ROOT, dir), path.join(tmp, dir), {recursive: true});
    }
    fs.writeFileSync(path.join(tmp, 'src/server.mjs'),
        'console.log(JSON.stringify({args: process.argv.slice(2), mask: process.umask()}));');
    const out = run('/bin/zsh', ['-f', './start.command'], {cwd: tmp, env: {...env, HOME: tmp, LC_ALL: 'fr_CA.UTF-8'}});
    assert.match(out, /^Démarrage de ZIDEKICK/);
    const {args, mask} = JSON.parse(out.trim().split('\n').at(-1));
    assert.equal(mask, 0o077);
    assert.deepEqual(args, ['--daten', userDataDir('darwin', env, tmp), '--mac-open']);

    // Die Hinweise müssen auch ohne eine passende Node-Version übersetzt sein.
    for (const [locale, lang] of [['de_DE.UTF-8', 'de'], ['nl_NL.UTF-8', 'en']]) {
        const failed = spawnSync('/bin/zsh', ['-f', '-c', 'node() { return 1; }; source ./start.command'],
            {cwd: tmp, env: {...env, HOME: tmp, LC_ALL: locale}, input: '\n', encoding: 'utf8', timeout: 5000});
        assert.equal(failed.status, 1);
        const strings = `packaging/macos/${lang}.lproj/Localizable.strings`;
        const expected = ['nodeRequired', 'pressEnter'].map(key => run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', strings]).trim());
        assert.deepEqual(failed.stdout.trim().split('\n'), expected);
    }

    const mode = file => fs.statSync(file).mode & 0o777;
    const fixture = path.join(tmp, 'empty.jsonl');
    fs.writeFileSync(fixture, '{}\n');
    const serverArgs = home => ['src/server.mjs', '--daten', userDataDir('darwin', env, home),
        '--port', '8836', '--nachspielen', fixture, '--zwift-install', home, '--zwift-daten', home, '--ohne-landkarte'];
    const nativeArgs = home => [...serverArgs(home), '--mac-launcher', '--ohne-fenster'];
    const expectConflict = home => assert.rejects(promisify(execFile)(process.execPath, nativeArgs(home),
        {cwd: ROOT, env: {...env, HOME: home}, timeout: 10000}), {code: 1, stdout: ''});

    // Auch ein fremder HTTP-Dienst am ausdrücklich gewählten Port darf kein „ready“ auslösen.
    const occupied = path.join(tmp, 'occupied');
    const listener = createServer((req, res) => res.end('OK')).listen(8836, '0.0.0.0');
    await once(listener, 'listening');
    try {
        await expectConflict(occupied);
        const log = path.join(userDataDir('darwin', env, occupied), 'protokoll-8836.log');
        assert.match(fs.readFileSync(log, 'utf8'), /Port 8836/);
    } finally { listener.close(); }

    const previousMask = process.umask(0o022);
    try {
        for (const order of [['source', 'app'], ['app', 'source']]) {
            const home = path.join(tmp, order[0]), data = userDataDir('darwin', env, home);
            const childEnv = {...env, HOME: home};
            for (const kind of order) {
                const app = kind === 'app';
                const child = spawn(process.execPath, app ? nativeArgs(home) : [...serverArgs(home), '--mac-open'],
                    {cwd: ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'inherit']});
                const exit = once(child, 'exit');
                try {
                    let output = '';
                    child.stdout.setEncoding('utf8');
                    const timer = setTimeout(() => child.kill(), 15000);
                    try {
                        for await (const chunk of child.stdout.iterator({destroyOnReturn: false})) {
                            output += chunk;
                            if (output.includes(app ? 'ready 8836\n' : '/steuerung')) break;
                        }
                    } finally { clearTimeout(timer); }
                    child.stdout.resume(); // weiter leeren, damit der Server nie an einer vollen Pipe hängt
                    if (app) assert.equal(output, 'ready 8836\n');
                    else assert.match(output, /localhost:8836\/steuerung/);
                    const log = path.join(data, 'protokoll-8836.log');
                    assert.equal(mode(data), 0o700);
                    assert.equal(mode(log), 0o600);
                    assert.equal(mode(path.join(data, 'https.json')), 0o600);
                    assert.ok(!fs.existsSync(path.join(data, 'launcher.log')));
                    assert.ok(!fs.readFileSync(log, 'utf8').includes(home));
                    const status = await (await fetch('http://127.0.0.1:8836/api/status')).json();
                    assert.equal(status.port, 8836);
                    const diagnostics = await (await fetch('http://127.0.0.1:8836/api/log')).json();
                    assert.ok(diagnostics.lines.length && !JSON.stringify(diagnostics.lines).includes(home));
                    if (app) {
                        await expectConflict(home);
                        // Ohne --port findet die Portwahl das laufende ZIDEKICK (gespeicherter Port 8836),
                        // und die zweite App-Kopie bekommt den Hinweis, es zu öffnen, statt abzubrechen.
                        fs.writeFileSync(path.join(data, 'port.json'), JSON.stringify({ride: 8836}));
                        // (ohne --port, PORT und --nachspielen: sonst gilt der Port als vorgegeben, Nachspiel-Läufe leiten nie um)
                        const native = nativeArgs(home), skip = new Set(['--port', '--nachspielen']);
                        // asynchron, damit dieser Prozess die Pipe des laufenden Servers weiter leert
                        const again = await promisify(execFile)(process.execPath, native.filter((a, i) => !skip.has(a) && !skip.has(native[i - 1])),
                            {cwd: ROOT, env: {...childEnv, PORT: ''}, timeout: 10000}).then(out => ({code: 0, ...out}), e => e);
                        assert.deepEqual([again.code, again.stdout], [0, 'running 8836\n'],
                            `zweiter Start: ${again.signal || ''} ${again.stderr || ''} ${(() => {
                                try { return fs.readFileSync(path.join(data, 'protokoll-8787.log'), 'utf8').slice(-1500); } catch { return ''; }
                            })()}`);
                    }
                } finally { child.kill(); await exit; }
                if (kind === order[0]) {
                    fs.chmodSync(data, 0o755);
                    fs.chmodSync(path.join(data, 'https.json'), 0o644);
                }
            }
        }
    } finally { process.umask(previousMask); }

    const before = process.env.HOME;
    try {
        process.env.HOME = tmp;
        const data = userDataDir(), other = path.join(tmp, 'unrelated');
        fs.mkdirSync(other, {mode: 0o755});
        fs.chmodSync(other, 0o755);
        prepareMacData(other);
        fs.mkdirSync(path.dirname(data), {recursive: true});
        fs.symlinkSync(other, data);
        assert.throws(() => prepareMacData(data));
        fs.unlinkSync(data);
        fs.writeFileSync(data, 'file');
        assert.throws(() => prepareMacData(data));
        fs.unlinkSync(data);
        assert.equal(mode(other), 0o755);
        prepareMacData(data);
        const history = path.join(data, 'fahrt.jsonl'), unrelated = path.join(data, 'keep.txt');
        fs.writeFileSync(history, 'ride\n');
        fs.writeFileSync(unrelated, 'unchanged');
        fs.chmodSync(unrelated, 0o644);
        const token = path.join(data, 'token.json');
        fs.symlinkSync(unrelated, token);
        assert.throws(() => prepareMacData(data));
        fs.unlinkSync(token);
        fs.linkSync(unrelated, token);
        assert.throws(() => prepareMacData(data));
        fs.unlinkSync(token);
        prepareMacData(data);
        assert.equal(mode(history), 0o600);
        assert.equal(mode(unrelated), 0o644);
        for (const name of ['protokoll', 'automatik']) {
            const file = path.join(data, name + '.log'), backup = path.join(data, name + '.alt.log');
            appendMacLog(file, 'x'.repeat(2 * 1024 * 1024));
            appendMacLog(file, 'new\n');
            assert.equal(fs.statSync(backup).size, 2 * 1024 * 1024);
            assert.equal(mode(backup), 0o600);
            assert.equal(mode(file), 0o600);
            assert.equal(fs.readFileSync(file, 'utf8'), 'new\n');
        }
        assert.equal(fs.readFileSync(history, 'utf8'), 'ride\n');
        for (const prefix of ['Route:', 'Startpunkt gelernt:', 'Log: Route gewählt', 'Gerät gekoppelt:'])
            assert.ok(!macLogText(prefix + ' private\nname').includes('private'));
        assert.ok(!macLogText('http://192.0.2.123').includes('192.0.2.'));
    } finally { process.env.HOME = before; }

    const stage = 'packaging/macos/stage-runtime.sh';
    const staged = path.join(tmp, 'staged files');
    run('bash', [stage, staged]);
    const files = fs.readFileSync(path.join(ROOT, 'packaging/macos/runtime-files.txt'), 'utf8').trim().split('\n');
    assert.deepEqual(fs.readdirSync(staged, {recursive: true}).filter(f => fs.statSync(path.join(staged, f)).isFile()).sort(), files.sort());
    // Dasselbe Skript mit einer unerwünschten Datei und einem symbolisch verlinkten Ordner prüfen.
    const packaging = path.join(tmp, 'packaging/macos');
    fs.mkdirSync(packaging, {recursive: true});
    fs.copyFileSync(path.join(ROOT, stage), path.join(tmp, stage));
    fs.writeFileSync(path.join(packaging, 'runtime-files.txt'), 'src/server.mjs\n');
    fs.writeFileSync(path.join(tmp, 'src/token.json'), 'private');
    const dest = path.join(tmp, 'bundle');
    run('bash', [stage, dest], {cwd: tmp});
    assert.deepEqual(fs.readdirSync(path.join(dest, 'src')), ['server.mjs']);
    fs.renameSync(path.join(tmp, 'src'), path.join(tmp, 'moved'));
    fs.symlinkSync('moved', path.join(tmp, 'src'));
    assert.throws(() => run('bash', [stage, dest], {cwd: tmp, stdio: 'pipe'}));
    console.log('macOS data, readiness, retention and installer checks passed.');
} finally { fs.rmSync(tmp, {recursive: true, force: true}); }
