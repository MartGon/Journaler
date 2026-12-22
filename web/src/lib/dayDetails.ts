import type { Archive } from "./archive";
import { mentionedImages } from "./imageCleanup";
import { plainText } from "./search";

/*
 * What the calendar shows about each day besides its date: a title and whether it has
 * pictures. The server can't read entries, so this is worked out in the browser, first
 * from the archive (every day, decrypted) and then from edits as they're made.
 */

export interface DayDetails {
  /** The entry's first line: its heading if it starts with one. Empty if it's only pictures. */
  title: string;
  /** Whether the title is a heading, rather than the start of the text. */
  heading: boolean;
  pictures: number;
}

const MAX_TITLE = 90;

export function describeDay(markdown: string): DayDetails {
  const [first = ""] = plainText(markdown).split("\n");
  const withoutImages = markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  return {
    title: truncate(first.trim()),
    heading: /^\s*#{1,6}[ \t]+\S/.test(withoutImages),
    pictures: new Set(mentionedImages(markdown)).size,
  };
}

function truncate(text: string): string {
  if (text.length <= MAX_TITLE) return text;
  const space = text.lastIndexOf(" ", MAX_TITLE);
  return `${text.slice(0, space > MAX_TITLE / 2 ? space : MAX_TITLE).replace(/[\s,;:.–—-]+$/, "")}…`;
}

export class DayDetailsStore {
  /** Replaced, never modified, on every change. */
  current: ReadonlyMap<string, DayDetails> = new Map();
  private listeners = new Set<() => void>();
  /** Days edited since the running refresh began: what it read for them may be outdated. */
  private edited = new Set<string>();
  private refreshing: Promise<void> | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Records a day's current text. */
  set(date: string, markdown: string) {
    this.edited.add(date);
    const next = new Map(this.current);
    if (markdown.trim() === "") {
      if (!next.delete(date)) return;
    } else {
      const details = describeDay(markdown);
      const before = next.get(date);
      if (before && before.title === details.title && before.heading === details.heading && before.pictures === details.pictures) return;
      next.set(date, details);
    }
    this.update(next);
  }

  /** Reads every day again; only days that changed are downloaded. */
  refresh(archive: Archive): Promise<void> {
    this.refreshing ??= this.load(archive).finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async load(archive: Archive) {
    this.edited.clear();
    const { entries } = await archive.refresh();
    const next = new Map(entries.map((e) => [e.date, describeDay(e.markdown)]));
    for (const date of this.edited) {
      const details = this.current.get(date);
      if (details) next.set(date, details);
      else next.delete(date);
    }
    this.update(next);
  }

  private update(next: ReadonlyMap<string, DayDetails>) {
    this.current = next;
    for (const listener of this.listeners) listener();
  }
}
