// Sprache der Meldungen, die der Server selbst formuliert (Automatik, Abbiegen, Anmeldung).
// Die Seite übersetzt ihre eigenen Texte selbst; hier nur, was als fertiger Satz vom Server kommt.
// Richtungswörter (links, rechts, geradeaus, wenden …) bleiben intern deutsch und werden nur für
// die Anzeige übersetzt.
// Deutsch und Englisch stehen im Code: tx(de, en). Weitere Sprachen kommen aus
// src/lang/<Sprache>.json, einem Wörterbuch vom deutschen Text zur Übersetzung; fehlt dort ein
// Eintrag, gilt Englisch. Platzhalter {name} füllt tx aus dem dritten Argument.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const LANGS = ['de', 'en', 'fr', 'es', 'it'];
export const LOCALES = {de: 'de-DE', en: 'en-GB', fr: 'fr-FR', es: 'es-ES', it: 'it-IT'};
const LANG_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lang');
const dicts = {};
// Wörterbuch einer Sprache (leer für Deutsch und Englisch); bei jedem Sprachwechsel frisch gelesen,
// damit verbesserte Übersetzungen ohne Neustart greifen
export function dict(l = current) {
    if (l === 'de' || l === 'en') return {};
    if (!dicts[l]) try { dicts[l] = JSON.parse(fs.readFileSync(path.join(LANG_DIR, `${l}.json`), 'utf8')); }
    catch { dicts[l] = {}; }
    return dicts[l];
}

let current = 'de';
export function setLang(l) { current = LANGS.includes(l) ? l : 'de'; delete dicts[current]; }
export const getLang = () => current;
export const fill = (s, v) => v ? s.replace(/\{(\w+)\}/g, (m, k) => k in v ? String(v[k]) : m) : s;
export const tx = (de, en, v) => fill(current === 'de' ? de : current === 'en' ? en : (dict()[de] ?? en), v);

const WORD_EN = {links: 'left', rechts: 'right', geradeaus: 'straight on', wenden: 'U-turn',
    'links halten': 'keep left', 'rechts halten': 'keep right', halblinks: 'bear left', halbrechts: 'bear right'};
export const word = w => current === 'de' ? w : current === 'en' ? (WORD_EN[w] || w) : (dict()[w] ?? WORD_EN[w] ?? w);
