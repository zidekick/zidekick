// Prüft die Sprachen: Jeder Text aus tx(…) und data-t in Seiten und Server hat eine Übersetzung in
// src/lang/fr|es|it.json mit denselben Platzhaltern; der Server übersetzt seine Meldungen; die Seiten
// bekommen Sprache und Wörterbuch mit; die Automatik meldet sich auf Französisch. Dazu die Einheiten
// (metrisch/imperial): Einstellung im Server, data-units in der Seite, Umrechnung in public/einheiten.js.
// Aufruf: node test/sprachen.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {ROOT, ownIdOf, startReplay, checker} from './replay.mjs';
import {check as checkTexts, EXTRA_LANGS} from '../tools/texte.mjs';
import {setLang, tx, word} from '../src/i18n.mjs';

const {check, abort, report} = checker('Sprachen');

try {
    // Wörterbücher vollständig
    for (const [l, p] of Object.entries(checkTexts())) {
        check(!p.missing.length, `${l}: alle Texte übersetzt`, p.missing.slice(0, 5).join(' | '));
        check(!p.badPlaceholders.length, `${l}: Platzhalter stimmen`, p.badPlaceholders.slice(0, 5).join(' | '));
    }
    check(EXTRA_LANGS.join() === 'fr,es,it', 'Sprachen fr, es, it');

    // Übersetzen im Server: Deutsch/Englisch aus dem Code, sonst Wörterbuch, Platzhalter gefüllt
    setLang('fr');
    check(tx('Automatik aus.', 'Auto off.') === 'Pilote auto désactivé.', 'fr aus dem Wörterbuch', tx('Automatik aus.', 'Auto off.'));
    check(tx('Zwift hat {what} genommen.', 'Zwift took {what}.', {what: 'X'}) === 'Zwift a pris X.', 'Platzhalter gefüllt');
    check(tx('Gibt es nicht', 'Does not exist') === 'Does not exist', 'fehlende Übersetzung → Englisch');
    check(word('links') === 'à gauche', 'Richtungswort übersetzt', word('links'));
    setLang('it'); check(word('rechts') === 'destra', 'it: Richtungswort');
    setLang('en'); check(tx('Automatik aus.', 'Auto off.') === 'Auto off.', 'en aus dem Code');
    setLang('de'); check(tx('Zwift hat {what} genommen.', 'x', {what: 'Y'}) === 'Zwift hat Y genommen.', 'de mit Platzhalter');
    setLang('xx'); check(tx('a', 'b') === 'a', 'unbekannte Sprache → Deutsch');

    // Umrechnung der Anzeige (public/einheiten.js) wie im Browser: data-units und lang aus <html>
    const units = (u, lang = 'de') => {
        const ctx = {document: {documentElement: {dataset: {units: u}, lang}}};
        ctx.window = ctx;
        vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'einheiten.js'), 'utf8'), ctx);
        return ctx.zkUnits;
    };
    const M = units('metric'), I = units('imperial', 'en');
    check(!M.imperial && M.km(12.345) === '12,3 km' && M.m(1234) === '1.234 m' && M.kmh(31.6) === '32 km/h', 'metrisch unverändert', [M.km(12.345), M.m(1234), M.kmh(31.6)].join(' | '));
    check(M.short(950) === '950 m' && M.short(1500) === '1,5 km', 'metrisch: kurze Wege', M.short(950) + ' | ' + M.short(1500));
    check(I.imperial && I.km(16.09344) === '10.0 mi' && I.m(304.8) === '1,000 ft' && I.kmh(40) === '25 mph', 'imperial: mi, ft, mph', [I.km(16.09344), I.m(304.8), I.kmh(40)].join(' | '));
    check(I.short(100) === '330 ft' && I.short(1609.344) === '1 mi', 'imperial: kurze Wege in ft, dann mi', I.short(100) + ' | ' + I.short(1609.344));
    check(I.paceSec(16.09344) === 360 && M.paceSec(10) === 360, 'Pace je mi bzw. km');
    check(units(undefined).DIST === 'km' && Math.abs(I.toKm(I.dist(42)) - 42) < 1e-9, 'ohne Angabe metrisch; Umrechnung umkehrbar');

    // Laufender Server: Sprache umstellen, Seite trägt lang und Wörterbuch, Automatik meldet auf Französisch
    const srv = await startReplay(path.join(ROOT, 'test', 'daten', 'anfahrt-london.jsonl'), 8797);
    try {
        const r = await srv.call('/api/settings', {lang: 'es'});
        check(r.lang === 'es', 'Sprache es wählbar', JSON.stringify(r));
        const html = await (await fetch('http://localhost:8797/steuerung')).text();
        check(html.includes('<html lang="es"'), 'Seite mit lang="es"');
        const m = html.match(/<script>window\.ZK_DICT=(.*?);<\/script>/);
        check(!!m && JSON.parse(m[1])['Einstellungen'] === 'Ajustes', 'Wörterbuch in der Seite', m ? m[1].slice(0, 80) : 'fehlt');
        check(!html.includes('ZK_DICT=') || html.indexOf('ZK_DICT=') < html.indexOf('<script>\n'), 'Wörterbuch vor den Skripten der Seite');
        const man = await (await fetch('http://localhost:8797/manifest.webmanifest')).json();
        check(man.lang === 'es' && /^Ciclocomputador/.test(man.description), 'App-Beschreibung auf Spanisch', man.description);

        // Einheiten: speichern, in der Seite als data-units, Unbekanntes wird nicht übernommen
        const u = await srv.call('/api/settings', {units: 'imperial'});
        check(u.units === 'imperial', 'Einheiten imperial wählbar', JSON.stringify(u));
        check((await (await fetch('http://localhost:8797/')).text()).includes('data-units="imperial"'), 'Karte mit data-units="imperial"');
        check((await srv.call('/api/settings', {units: 'furlongs'})).units === 'imperial', 'unbekannte Einheit ignoriert');
        check((await srv.call('/api/settings', {units: 'metric'})).units === 'metric', 'zurück auf metrisch');

        await srv.call('/api/settings', {lang: 'fr'});
        check((await srv.call('/api/select', {own: ownIdOf('London 25')})).ok, 'eigene Route wählbar');
        check((await srv.call('/api/steer', {auto: true})).on === true, 'Automatik an');
        await srv.call('/api/nachspielen', {preselect: 0});
        await srv.step(1000);
        const notes = srv.autoLog().map(e => e.what);
        check(notes.some(n => /présélectionné/.test(n) && /« à droite »/.test(n)), 'Meldung der Automatik auf Französisch', JSON.stringify(notes.slice(-4)));

        await srv.call('/api/settings', {lang: 'de'});
        const de = await (await fetch('http://localhost:8797/steuerung')).text();
        check(de.includes('<html lang="de"') && !de.includes('ZK_DICT='), 'zurück auf Deutsch ohne Wörterbuch');
    } finally { srv.stop(); }
} catch (e) { abort(e); }
report();
