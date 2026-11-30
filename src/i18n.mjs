// Sprache der Meldungen, die der Server selbst formuliert (Automatik, Abbiegen, Anmeldung).
// Die Seite übersetzt ihre eigenen Texte selbst; hier nur, was als fertiger Satz vom Server kommt.
// Richtungswörter (links, rechts, geradeaus, wenden …) bleiben intern deutsch und werden nur für
// die Anzeige übersetzt.
let current = 'de';
export const LANGS = ['de', 'en'];
export function setLang(l) { current = LANGS.includes(l) ? l : 'de'; }
export const getLang = () => current;
export const tx = (de, en) => current === 'en' ? en : de;

const WORD_EN = {links: 'left', rechts: 'right', geradeaus: 'straight on', wenden: 'U-turn',
    'links halten': 'keep left', 'rechts halten': 'keep right', halblinks: 'bear left', halbrechts: 'bear right'};
export const word = w => current === 'en' ? (WORD_EN[w] || w) : w;
