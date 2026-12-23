/*
 * Which parts of a page are collapsed: a preference of this device, kept out of the text.
 * Stored without anything from the entry, only positions ("the 2nd and 5th thing that can
 * be collapsed, of 7"). If their number has changed meanwhile, say by an edit on another
 * device, the positions mean something else, and everything starts expanded.
 */

const KEY = "journaler:folds";
const MAX_PAGES = 200;

type Stored = Record<string, { of: number; folded: number[] }>;

function read(): Stored {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Stored) : {};
  } catch {
    return {};
  }
}

export function savedFolds(page: string, of: number): number[] {
  const saved = read()[page];
  return saved?.of === of && Array.isArray(saved.folded) ? saved.folded : [];
}

export function saveFolds(page: string, of: number, folded: number[]) {
  const { [page]: before, ...rest } = read();
  if (!before && folded.length === 0) return;
  // The page just used goes last; the ones unused for longest are dropped.
  const pages = Object.entries(rest).slice(-(MAX_PAGES - 1));
  if (folded.length > 0) pages.push([page, { of, folded }]);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(pages)));
  } catch {
    // Storage disabled or full: they just aren't remembered.
  }
}

/** Page names are dates written on, so they go on sign-out. */
export function clearFolds() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}
