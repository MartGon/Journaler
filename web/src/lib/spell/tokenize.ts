export interface Token {
  word: string;
  start: number;
  end: number;
}

// Letters (any script, with combining marks), joined by inner apostrophes or hyphens:
// "aujourd'hui", "l’école", "well-being".
const WORD = /[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*/gu;

/**
 * Finds the words worth spell-checking in a run of text. Skips things that are not
 * prose: acronyms (ALL CAPS), single letters, words glued to digits ("3rd"), and
 * parts of URLs, emails or file names.
 */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(WORD)) {
    const word = match[0];
    const start = match.index;
    const end = start + word.length;
    const before = text[start - 1] ?? " ";
    const after = text[end] ?? " ";
    if (word.length < 2) continue;
    if (word === word.toUpperCase() && word !== word.toLowerCase()) continue;
    if (/\d/.test(before) || /\d/.test(after)) continue;
    if (/[/@\\_#]/.test(before) || /[/@\\_]/.test(after)) continue;
    // "example.com", "notes.md": a dot directly followed by a letter.
    if ((before === "." && /\p{L}/u.test(text[start - 2] ?? "")) || (after === "." && /\p{L}/u.test(text[end + 1] ?? ""))) continue;
    // mixedCase identifiers like "iPhone" or "camelCase" are names, not words to correct.
    if (/\p{Ll}\p{Lu}/u.test(word)) continue;
    tokens.push({ word, start, end });
  }
  return tokens;
}
