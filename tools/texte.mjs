// Sammelt alle Texte, die ZIDEKICK übersetzt: tx('Deutsch', 'English') in Seiten und Server,
// data-t/data-tt/data-tp="Deutsch|English" in den Seiten, das Wörterbuch DICT_EN der Karte und die
// Richtungswörter. Schlüssel ist immer der deutsche Text; die Wörterbücher src/lang/<Sprache>.json
// ordnen ihm die Übersetzung zu.
// Aufruf: node tools/texte.mjs            → fehlende Übersetzungen je Sprache auflisten
//         node tools/texte.mjs --json     → alle Texte als [{de, en}] ausgeben
//         node tools/texte.mjs --unklar   → tx-Aufrufe, deren Text sich nicht auslesen lässt
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXTRA_LANGS = ['fr', 'es', 'it'];
const FILES = [
    ...fs.readdirSync(path.join(ROOT, 'public')).filter(f => /\.(html|js)$/.test(f)).map(f => 'public/' + f),
    ...fs.readdirSync(path.join(ROOT, 'src')).filter(f => f.endsWith('.mjs')).map(f => 'src/' + f),
];

// JS-Zeichenkette ab Position i (Anführungszeichen dort) lesen; null, wenn sie ${…} enthält
function readString(s, i) {
    const q = s[i];
    let out = '';
    for (let j = i + 1; j < s.length; j++) {
        const c = s[j];
        if (c === '\\') {
            const n = s[++j];
            out += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'u' ? String.fromCharCode(parseInt(s.slice(j + 1, (j += 4) + 1), 16)) : n;
            continue;
        }
        if (q === '`' && c === '$' && s[j + 1] === '{') return null;
        if (c === q) return {text: out, end: j + 1};
        out += c;
    }
    return null;
}
const skipWs = (s, i) => { while (/\s/.test(s[i])) i++; return i; };
const unHtml = t => t.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

export function collect() {
    const texts = new Map(), unclear = [];
    const add = (de, en, where) => { if (de && !texts.has(de)) texts.set(de, {de, en, where}); };
    for (const rel of FILES) {
        const s = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        if (rel === 'src/i18n.mjs') continue;
        // tx('…', '…')
        for (const m of s.matchAll(/\btx\(/g)) {
            let i = skipWs(s, m.index + 3);
            const a = /['"`]/.test(s[i]) && readString(s, i);
            if (a) { i = skipWs(s, a.end); if (s[i] === ',') i = skipWs(s, i + 1); }
            const b = a && /['"`]/.test(s[i]) && readString(s, i);
            const line = s.slice(0, m.index).split('\n').length;
            if (a && b) add(a.text, b.text, `${rel}:${line}`);
            else if (!/^tx\(\s*de\s*,\s*en\s*\)/.test(s.slice(m.index)))
                unclear.push(`${rel}:${line}: ${s.slice(m.index, m.index + 110).split('\n')[0]}`);
        }
        // data-t / data-tt / data-tp
        for (const m of s.matchAll(/\bdata-t[tp]?="([^"]*)"/g)) {
            const [de, en] = unHtml(m[1]).split('|');
            add(de, en, `${rel}:${s.slice(0, m.index).split('\n').length}`);
        }
        // Wörterbücher DICT_EN / WORD_EN: 'Deutsch': 'English'
        for (const name of ['DICT_EN', 'WORD_EN']) {
            const at = s.indexOf(`const ${name} = {`);
            if (at < 0) continue;
            const end = s.indexOf('};', at);
            const body = s.slice(at, end);
            for (const m of body.matchAll(/(?:'((?:\\.|[^'])*)'|([\p{L}]+))\s*:\s*'((?:\\.|[^'])*)'/gu))
                add((m[1] ?? m[2]).replace(/\\'/g, "'"), m[3].replace(/\\'/g, "'"), `${rel} ${name}`);
        }
    }
    return {texts: [...texts.values()], unclear};
}

const placeholders = t => [...t.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
export function check() {
    const {texts} = collect(), problems = {};
    for (const l of EXTRA_LANGS) {
        const file = path.join(ROOT, 'src', 'lang', `${l}.json`);
        const dict = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
        problems[l] = {
            missing: texts.filter(t => !(t.de in dict)).map(t => t.de),
            badPlaceholders: texts.filter(t => t.de in dict && placeholders(dict[t.de]) !== placeholders(t.de)).map(t => t.de),
            unused: Object.keys(dict).filter(k => !texts.some(t => t.de === k)),
        };
    }
    return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (process.argv.includes('--json')) console.log(JSON.stringify(collect().texts.map(({de, en}) => ({de, en})), null, 1));
    else if (process.argv.includes('--unklar')) console.log(collect().unclear.join('\n') || 'keine');
    else {
        const {texts} = collect();
        console.log(`${texts.length} Texte`);
        for (const [l, p] of Object.entries(check()))
            console.log(`${l}: ${p.missing.length} fehlen, ${p.badPlaceholders.length} mit falschen Platzhaltern, ${p.unused.length} unbenutzt`);
    }
}
