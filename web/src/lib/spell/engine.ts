/*
 * Multilingual spell checking. A word is correct if any enabled language (or the
 * personal dictionary) accepts it, so mixed English/French/Spanish text checks cleanly.
 *
 * Suggestions combine two sources:
 *  1. accent restoration: "manana" → "mañana", "ecole" → "école" (Hunspell's own
 *     suggestions miss many of these, e.g. the Spanish dictionary has no n/ñ mapping);
 *  2. Hunspell's suggestions from every language, ranked together by edit distance.
 */

export interface Checker {
  spell(word: string): boolean;
  suggest(word: string): string[];
}

const APOSTROPHES = /['’]/;

/** Removes diacritics: "Mañana" → "Manana". */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");

/** Accented letters that can replace a plain letter in English, French or Spanish. */
const ACCENTS: Record<string, string[]> = {
  a: ["á", "à", "â", "ä"],
  e: ["é", "è", "ê", "ë"],
  i: ["í", "î", "ï"],
  o: ["ó", "ô", "ö"],
  u: ["ú", "ù", "û", "ü"],
  n: ["ñ"],
  c: ["ç"],
  y: ["ÿ"],
};
for (const [base, list] of Object.entries(ACCENTS)) ACCENTS[base.toUpperCase()] = list.map((c) => c.toUpperCase());

const MAX_ACCENT_CHANGES = 3;
const MAX_ACCENT_CANDIDATES = 4000;

export class SpellEngine {
  private readonly checkers: Checker[];
  private personal = new Set<string>();

  constructor(checkers: Checker[], personal: Iterable<string> = []) {
    this.checkers = checkers;
    this.setPersonal(personal);
  }

  setPersonal(words: Iterable<string>) {
    this.personal = new Set(Array.from(words, (w) => w.toLowerCase()));
  }

  isCorrect(word: string): boolean {
    if (this.personal.has(word.toLowerCase())) return true;
    for (const variant of apostropheVariants(word)) {
      if (this.checkers.some((c) => c.spell(variant))) return true;
    }
    // Compounds the dictionaries don't list: fine if every part is a word.
    if (word.includes("-")) return word.split("-").every((part) => part.length < 2 || this.isCorrect(part));
    return false;
  }

  suggest(word: string, limit = 6): string[] {
    const candidates = new Map<string, number>();
    const add = (s: string, bonus: number) => {
      if (s === word || s.trim() === "") return;
      const score = distance(word, s) + bonus;
      const previous = candidates.get(s);
      if (previous === undefined || score < previous) candidates.set(s, score);
    };

    for (const fixed of this.accentFixes(word)) add(fixed, -1);
    for (const variant of apostropheVariants(word)) {
      for (const checker of this.checkers) {
        checker.suggest(variant).forEach((s, i) => add(s, i * 0.01 + (s.includes(" ") ? 1 : 0)));
      }
    }
    return [...candidates.entries()].sort((a, b) => a[1] - b[1]).slice(0, limit).map(([s]) => s);
  }

  /** Correct words that differ from `word` only in accents. */
  private accentFixes(word: string): string[] {
    const base = fold(word);
    const positions: number[] = [];
    for (let i = 0; i < base.length; i++) if (ACCENTS[base[i]!]) positions.push(i);
    const found = new Set<string>();
    let tried = 0;

    const visit = (chars: string[], from: number, changes: number) => {
      if (tried++ > MAX_ACCENT_CANDIDATES) return;
      const candidate = chars.join("");
      if (candidate !== word && this.checkers.some((c) => c.spell(candidate))) found.add(candidate);
      if (changes === MAX_ACCENT_CHANGES) return;
      for (let p = from; p < positions.length; p++) {
        const i = positions[p]!;
        const original = chars[i]!;
        for (const accented of ACCENTS[original]!) {
          chars[i] = accented;
          visit(chars, p + 1, changes + 1);
        }
        chars[i] = original;
      }
    };
    visit([...base], 0, 0);
    return [...found];
  }
}

function apostropheVariants(word: string): string[] {
  if (!APOSTROPHES.test(word)) return [word];
  return [word, word.replace(/’/g, "'"), word.replace(/'/g, "’")];
}

/**
 * Damerau–Levenshtein distance where differences in accents or case cost less than
 * real typos, so "Ecole" → "École" ranks above "Écale".
 */
export function distance(a: string, b: string): number {
  const fa = fold(a).toLowerCase();
  const fb = fold(b).toLowerCase();
  const rows = fa.length + 1;
  const cols = fb.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = fa[i - 1] === fb[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && fa[i - 1] === fb[j - 2] && fa[i - 2] === fb[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  const surface = a === b ? 0 : a.toLowerCase() === b.toLowerCase() ? 0.1 : fold(a) === fold(b) ? 0.2 : 0.3;
  return d[rows - 1]![cols - 1]! + (d[rows - 1]![cols - 1] === 0 ? surface : 0);
}
