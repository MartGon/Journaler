/*
 * Full-text search over decrypted entries, done entirely in the browser.
 *
 * Matching ignores case and accents, so "manana" finds "mañana" and "ete" finds "été":
 * handy when typing quickly in three languages. Every word of the query must appear
 * somewhere in the day; "quoted phrases" must appear as written.
 */

export interface SearchHit {
  date: string;
  /** Number of matches in the day. */
  count: number;
  snippet: string;
  /** [start, end) ranges in `snippet` to highlight. */
  highlights: [number, number][];
}

/** Lowercases and strips accents, mapping each folded character back to the original. */
export function fold(text: string): { folded: string; map: number[] } {
  let folded = "";
  const map: number[] = [];
  let i = 0;
  for (const char of text) {
    const f = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    folded += f;
    for (let k = 0; k < f.length; k++) map.push(i);
    i += char.length;
  }
  map.push(i);
  return { folded, map };
}

export const foldText = (text: string) => fold(text).folded;

/** Query terms, folded: words and "quoted phrases". */
export function parseQuery(query: string): string[] {
  const terms: string[] = [];
  for (const match of query.matchAll(/"([^"]*)"?|(\S+)/g)) {
    const term = foldText((match[1] ?? match[2] ?? "").trim().replace(/\s+/g, " "));
    if (term && !terms.includes(term)) terms.push(term);
  }
  // A term contained in a longer one adds nothing ("mar" when "mardi" is there).
  return terms.filter((t) => !terms.some((other) => other !== t && other.includes(t)));
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", amp: "&" };

/** The readable text of an entry: Markdown syntax and image references removed. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*(#{1,6}|>+|[-*+](?:[ \t]+\[[ xX]\])?|\d+[.)])[ \t]+/gm, "")
    .replace(/^[ \t]*([-*_][ \t]*){3,}$/gm, "")
    .replace(/(\*\*|__|\*|_|~~|`+)/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1")
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (_all, name: string) => ENTITIES[name]!)
    .replace(/[ \t]+/g, " ")
    .replace(/^ +| +$/gm, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Positions of every occurrence of each term in folded text, sorted. */
export function findAll(folded: string, terms: string[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const term of terms) {
    for (let at = folded.indexOf(term); at !== -1; at = folded.indexOf(term, at + term.length)) ranges.push([at, at + term.length]);
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

const CONTEXT = 70;

export function searchEntries(entries: { date: string; markdown: string }[], query: string): SearchHit[] {
  const terms = parseQuery(query);
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const entry of entries) {
    const text = plainText(entry.markdown);
    const { folded, map } = fold(text);
    if (!terms.every((t) => folded.includes(t))) continue;
    const ranges = findAll(folded, terms).map(([s, e]): [number, number] => [map[s]!, map[e]!]);
    hits.push({ date: entry.date, count: ranges.length, ...snippet(text, ranges) });
  }
  return hits;
}

/** A line of context around the first match, cut at word boundaries. */
function snippet(text: string, ranges: [number, number][]): { snippet: string; highlights: [number, number][] } {
  const [first] = ranges;
  if (!first) return { snippet: text.slice(0, CONTEXT * 2), highlights: [] };
  let start = Math.max(0, first[0] - CONTEXT);
  let end = Math.min(text.length, first[1] + CONTEXT * 1.5);
  if (start > 0) start = text.indexOf(" ", start) + 1 || start;
  if (end < text.length) end = text.lastIndexOf(" ", end) > first[1] ? text.lastIndexOf(" ", end) : end;
  const prefix = start > 0 ? "…" : "";
  // Block breaks become " · " (two characters longer), so shift positions after each.
  const raw = text.slice(start, end);
  const body = raw.replace(/\n/g, " · ");
  const at = (pos: number) => prefix.length + (pos - start) + 2 * (raw.slice(0, pos - start).match(/\n/g)?.length ?? 0);
  const highlights = ranges.filter(([s, e]) => s >= start && e <= end).map(([s, e]): [number, number] => [at(s), at(e)]);
  return { snippet: prefix + body + (end < text.length ? "…" : ""), highlights };
}
