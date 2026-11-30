// Prüft das Alter von Zwifts Daten ohne PC-Uhr (src/dataage.mjs), nachgestellt nach der Fahrt vom
// 25.11.2026: PC-Uhr rund 3,5 s daneben, Rohwerte 4,5–6,2 s, der Pfeil ruckte um ~50 m.
// Aufruf: node test/dataage.mjs
import {DataAge, BASE, MAX} from '../src/dataage.mjs';
import {checker} from './replay.mjs';

const {check, report} = checker('Datenalter');

// 1. Versatz der PC-Uhr: Rohwerte schwanken um die frühere 6-s-Grenze, das Alter bleibt ruhig
{
    const da = new DataAge();
    let t = 0, stamp = 1e6, prev = null, maxStep = 0, maxAge = 0;
    for (let i = 0; i < 600; i++) {
        t += 2000;
        stamp = t - 3500 - 1000 - (i * 7919 % 1700); // neue Daten, 1–2,7 s alt, Uhr 3,5 s daneben
        const raw = t - stamp;
        const a = da.age(raw, t, stamp);
        if (prev != null) maxStep = Math.max(maxStep, Math.abs(a - prev));
        maxAge = Math.max(maxAge, a); prev = a;
    }
    check(maxStep < 3000, 'falsch gehende PC-Uhr: kein Sprung über 3 s', `größter Schritt ${maxStep} ms`);
    check(maxAge <= BASE + 2000 + 2000, 'falsch gehende PC-Uhr: Alter bleibt im echten Bereich', `${maxAge} ms`);
}

// 2. Frischeste Messung bekommt das Grundalter, unabhängig vom Versatz
{
    for (const offset of [-8000, 0, 4500, 30000]) {
        const da = new DataAge();
        const a = da.age(1000 + offset, 0, 1);
        check(a === BASE, `Versatz ${offset} ms: erste Messung = Grundalter`, `${a}`);
    }
}

// 3. Zwift liefert nichts Neues (gleicher Zeitstempel): Daten altern weiter, kein Neustart
{
    const da = new DataAge();
    da.age(5000, 0, 100);
    const a1 = da.age(7000, 2000, 100), a2 = da.age(8000, 3000, 100), a3 = da.age(30000, 25000, 100);
    check(a1 === BASE + 2000 && a2 === BASE + 3000, 'gleicher Zeitstempel: altert mit der Zeit', `${a1}, ${a2}`);
    check(a3 === MAX, 'lange nichts Neues: begrenzt statt 0', `${a3}`);
    const a4 = da.age(5200, 27000, 21900);
    check(a4 < BASE + 1000, 'danach neue Daten: wieder frisch', `${a4}`);
}

// 4. Uhr wird gestellt (Versatz springt um 20 s): nach einer Messung wieder richtig
{
    const da = new DataAge();
    for (let i = 0; i < 20; i++) da.age(4000 + (i % 3) * 500, i * 2000, i);
    const jumped = da.age(24000, 40000, 100);
    const next = da.age(24500, 42000, 101);
    check(jumped === BASE && next === BASE + 500, 'Uhr gestellt: Versatz neu gelernt', `${jumped}, ${next}`);
    const back = da.age(3900, 44000, 102); // Uhr zurück: kleinerer Rohwert ist sofort die neue Basis
    check(back === BASE, 'Uhr zurückgestellt: sofort richtig', `${back}`);
}

// 5. Kein Zeitstempel: 0 wie bisher
check(new DataAge().age(null, 0) === 0, 'ohne Zeitstempel: Alter 0');

report();
