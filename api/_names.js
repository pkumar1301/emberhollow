// Avatar-name filter: blocks slurs, sexual terms and insults in English, Hindi (Devanagari and romanized),
// Spanish, German and French, including common disguises (accents, l33t digits, repeated letters,
// separators like "f.u_c-k").
//
// Two lists keep false positives down:
//   ANYWHERE: distinctive words that are blocked even inside a longer name ("xFuckerx").
//   WHOLE:    short words that also occur inside innocent words ("ass" in "Classic", "pute" in "Computer"),
//             so they are blocked only as a whole word of the name, or with only digits around them.

const ANYWHERE = [
  // English
  'fuck', 'fck', 'motherf', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'fagot', 'retard', 'bitch', 'biatch',
  'whore', 'slut', 'bastard', 'asshole', 'arsehole', 'dickhead', 'bollock', 'wanker', 'twat', 'pussy', 'penis',
  'vagina', 'blowjob', 'handjob', 'cumshot', 'jizz', 'dildo', 'porn', 'hentai', 'molest', 'pedophil', 'paedophil',
  'incest', 'masturb', 'orgasm', 'wetback', 'tranny', 'raghead', 'towelhead', 'beaner', 'hitler', 'siegheil',
  'kkk', 'jihad', 'genocide', 'holocaust',
  // Hindi / Urdu, romanized (several spellings each)
  'chutiya', 'chutia', 'chootiya', 'chutiye', 'choot', 'madarchod', 'maderchod', 'madarchood', 'behenchod',
  'bhenchod', 'bhenchood', 'behanchod', 'benchod', 'bhosdi', 'bhosadi', 'bhosda', 'gandu', 'gaandu', 'gaand',
  'randwa', 'harami', 'haramkhor', 'haraamzada', 'haramzada', 'kamina', 'kameena', 'lawda', 'lavde', 'lodu',
  'jhaat', 'jhant', 'chudai', 'chinal', 'bhadwa', 'bhadva', 'bhadwe',
  // Hindi, Devanagari
  'चूतिया', 'चुतिया', 'चूत', 'मादरचोद', 'बहनचोद', 'भेनचोद', 'भोसड़ी', 'भोसडी', 'भोसड़ा', 'गांडू', 'गाँडू', 'गांड',
  'रंडी', 'हरामी', 'हरामज़ादा', 'हरामजादा', 'कमीना', 'लंड', 'लौड़ा', 'लौडा', 'झाट', 'चुदाई', 'भड़वा', 'भडवा', 'छिनाल',
  'कुतिया', 'हिजड़ा', 'हिजडा', 'चमार', 'भंगी',
  // Spanish
  'putita', 'hijodeputa', 'hijueputa', 'jueputa', 'pendejo', 'pendeja', 'cabron', 'gilipollas', 'mamada',
  'chingar', 'chingada', 'chingon', 'maricon', 'mariposon', 'culero', 'culiao', 'follar', 'mierda', 'cojone',
  'malparido', 'gonorrea', 'sudaca', 'panocha',
  // German
  'scheisse', 'scheiss', 'arschloch', 'fotze', 'wichser', 'hurensohn', 'schlampe', 'ficken', 'schwuchtel',
  'missgeburt', 'kanake', 'muschi', 'pimmel', 'mistkerl', 'drecksau', 'vollidiot', 'judensau',
  // French
  'merde', 'putain', 'encule', 'salope', 'connard', 'connasse', 'conasse', 'tapette', 'couille', 'niquer',
  'filsdepute', 'batard', 'bougnoule', 'petasse', 'branleur', 'pouffiasse', 'enfoire'
];
const WHOLE = [
  // English
  'ass', 'arse', 'cum', 'cock', 'dick', 'fag', 'tit', 'tits', 'boob', 'boobs', 'sex', 'sexy', 'rape', 'rapist',
  'anal', 'anus', 'nob', 'knob', 'prick', 'piss', 'thot', 'milf', 'nig', 'nigg', 'niger', 'wtf', 'stfu', 'fuk', 'fuq',
  'pedo', 'paedo', 'nazi', 'nazis', 'coon', 'spic', 'gook', 'chink', 'kike', 'dyke',
  // Hindi
  'mc', 'bc', 'bkl', 'gand', 'lund', 'loda', 'lauda', 'randi', 'kutta', 'kutte', 'kutti', 'chod', 'tatti', 'suar',
  'saala', 'saali', 'hijra', 'chakka', 'chamar', 'bhangi',
  // Spanish
  'puta', 'puto', 'putas', 'putos', 'culo', 'joder', 'teta', 'tetas', 'cagar', 'pito', 'pene', 'verga', 'pinche',
  'marica', 'joto', 'zorra', 'cono', 'polla', 'carajo', 'chinga', 'cabrona', 'negro', 'facha',
  // German
  'arsch', 'fick', 'hure', 'neger', 'schwanz', 'titte', 'spast',
  // French
  'pute', 'putes', 'cul', 'zob', 'bite', 'pd', 'pede', 'nique', 'chatte', 'ntm', 'fdp'
];

const LEET = { 0: 'o', 1: 'i', 2: 'z', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g', '@': 'a', '$': 's', '!': 'i', '|': 'i', '+': 't', '€': 'e' };

// Lowercase, strip accents from Latin letters (keep Devanagari signs), map digits and symbols to letters.
function fold(text, mapDigits) {
  let s = String(text).toLowerCase().replace(/ß/g, 'ss');
  s = s.normalize('NFD').replace(/([a-z])[̀-ͯ]+/g, '$1').normalize('NFC');
  if (mapDigits) s = s.replace(/[0-9@$!|+€]/g, c => LEET[c] || c);
  return s;
}
const squeeze = s => s.replace(/(\p{L})\1{2,}/gu, '$1$1');
const squash = s => s.replace(/[^\p{L}\p{M}]/gu, '');
const dedupe = s => s.replace(/(\p{L})\1+/gu, '$1');

const ANY = [...new Set(ANYWHERE.map(w => fold(w, false)))];
const hasDouble = w => /(\p{L})\1/u.test(w);
const TOK = new Set(WHOLE.map(w => fold(w, false)));

// Returns true when the name contains a blocked word.
export function isOffensive(name) {
  for (const mapDigits of [false, true]) {
    const flat = squash(fold(name, mapDigits));                // "F.u_c-k" -> "fuck"
    const two = squeeze(flat), one = dedupe(flat);              // "fuuuck" -> "fuuck" / "fuck"
    // Words with a double letter ("nigger", "jizz") are matched with doubles kept, so "Nigeria" stays allowed;
    // the rest also match with every repeat removed ("Fuuuuck").
    if (ANY.some(w => flat.includes(w) || two.includes(w) || (!hasDouble(w) && one.includes(w)))) return true;
  }
  // Whole words: split on separators, digits, and camelCase ("BigAss", "Ass_99", "xAssx" is not split).
  const raw = String(name).replace(/([a-z])([A-Z])/g, '$1 $2');
  for (const mapDigits of [false, true]) {
    const words = fold(raw, false).split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    if (mapDigits) words.push(...fold(raw, true).split(/[^\p{L}\p{M}]+/u).filter(Boolean));
    for (const w of words) if (TOK.has(w) || TOK.has(squeeze(w)) || TOK.has(dedupe(w))) return true;
  }
  return false;
}
