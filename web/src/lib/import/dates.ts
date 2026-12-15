import { foldText } from "../search";

/*
 * Recognises a date written at the start of a line, in English, French or Spanish:
 *
 *   Monday, 14 December 2026 · December 14th, 2026 · 14 Dec · Mon 14/12
 *   lundi 14 décembre 2026 · le 1er janvier · 14 déc.
 *   lunes, 14 de diciembre de 2026 · 1º de enero
 *   2026-12-14 · 14/12/2026 · 12/14/26 (with the month-first setting) · 14.12.
 *
 * A title may follow the date after a dash, colon or similar: "14 December – Lyon".
 */

export type DateOrder = "dmy" | "mdy";

export interface DateLine {
  /** ISO date, YYYY-MM-DD. */
  date: string;
  /** Text after the date, if any (a title for the day). */
  rest: string;
  /** Whether the year was written; when not, `fallbackYear` was used. */
  hasYear: boolean;
}

const MONTHS: Record<string, number> = {};
const addMonths = (names: string[][]) => names.forEach((list, i) => list.forEach((name) => (MONTHS[name] = i + 1)));
addMonths([
  ["january", "jan", "janvier", "janv", "enero", "ene"],
  ["february", "feb", "fevrier", "fevr", "fev", "febrero"],
  ["march", "mar", "mars", "marzo"],
  ["april", "apr", "avril", "avr", "abril", "abr"],
  ["may", "mai", "mayo"],
  ["june", "jun", "juin", "junio"],
  ["july", "jul", "juillet", "juil", "julio"],
  ["august", "aug", "aout", "agosto", "ago"],
  ["september", "sep", "sept", "septembre", "septiembre", "setiembre", "set"],
  ["october", "oct", "octobre", "octubre"],
  ["november", "nov", "novembre", "noviembre"],
  ["december", "dec", "decembre", "diciembre", "dic"],
]);

const WEEKDAYS = new Set(
  [
    "monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun",
    "lundi mardi mercredi jeudi vendredi samedi dimanche lun mer jeu ven sam dim",
    "lunes martes miercoles jueves viernes sabado domingo mie jue vie sab dom",
  ]
    .join(" ")
    .split(" "),
);

/** Words that can sit between the parts of a date: "the", "of", "de", "del", "le". */
const FILLER = new Set(["the", "of", "de", "del", "le", "el"]);

const MONTH_NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const DAY = String.raw`(\d{1,2})(?:st|nd|rd|th|er|º|°|o)?`;

function valid(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1000 || year > 9999) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** What may follow a date: nothing, or a separator and a title. */
const TAIL = String.raw`\s*(?:$|[-–—:|·•.,]\s*(.*)$|\((.*)\)\s*$)`;

const patterns: { re: RegExp; read: (m: RegExpMatchArray, order: DateOrder) => [string | undefined, number, number] }[] = [
  // 2026-12-14, 2026/12/14
  { re: new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})` + TAIL), read: (m) => [m[1], Number(m[2]), Number(m[3])] },
  // 14/12/2026, 12/14/26, 14.12., 14/12
  {
    re: new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?\.?` + TAIL),
    read: (m, order) => (order === "dmy" ? [m[3], Number(m[2]), Number(m[1])] : [m[3], Number(m[1]), Number(m[2])]),
  },
  // 14 december 2026, 14 de diciembre de 2026, 1er janvier
  {
    re: new RegExp(String.raw`^${DAY}\s+(?:(?:de|of)\s+)?(${MONTH_NAMES})\.?(?:\s+(?:(?:de|del)\s+)?(\d{4}))?` + TAIL),
    read: (m) => [m[3], MONTHS[m[2]!]!, Number(m[1])],
  },
  // december 14th 2026, december 14
  {
    re: new RegExp(String.raw`^(${MONTH_NAMES})\.?\s+${DAY}(?:\s+(\d{4}))?` + TAIL),
    read: (m) => [m[3], MONTHS[m[1]!]!, Number(m[2])],
  },
];

export function parseDateLine(text: string, options: { fallbackYear: number; order: DateOrder }): DateLine | null {
  const original = text.trim();
  if (!original || original.length > 120) return null;
  // Work on a folded copy, but keep the original's tail (titles keep their accents and case).
  let line = foldText(original).replace(/,/g, " ").replace(/\s+/g, " ").trim();
  const words = line.split(" ");
  while (words.length && (WEEKDAYS.has(words[0]!.replace(/\.$/, "")) || FILLER.has(words[0]!))) words.shift();
  line = words.join(" ");

  for (const { re, read } of patterns) {
    const m = line.match(re);
    if (!m) continue;
    const [year, month, day] = read(m, options.order);
    const iso = valid(year ? fullYear(year) : options.fallbackYear, month, day);
    if (!iso) return null;
    const tailFolded = (m[m.length - 2] ?? m[m.length - 1] ?? "").trim();
    return { date: iso, rest: tailFolded ? originalTail(original, tailFolded) : "", hasYear: !!year };
  }
  return null;
}

/** The title after the date, taken from the original text so accents and case survive. */
function originalTail(original: string, foldedTail: string): string {
  const folded = foldText(original);
  const at = folded.lastIndexOf(foldedTail);
  // Folding keeps length for Latin text; fall back to the folded tail otherwise.
  return at >= 0 && folded.length === original.length ? original.slice(at, at + foldedTail.length).trim() : foldedTail;
}
